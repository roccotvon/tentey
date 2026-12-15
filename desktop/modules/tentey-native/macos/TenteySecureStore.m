// Tentey's session store on macOS: the Keychain. Also registers Tentey's fonts (Geist and
// Instrument Serif) for this process, so text can use them by PostScript name.

#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <Security/Security.h>

static NSString *const kService = @"xyz.tentey.desktop";

@interface TenteySecureStore : NSObject <RCTBridgeModule>
@end

@implementation TenteySecureStore

RCT_EXPORT_MODULE(TenteySecureStore)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

#pragma mark - Fonts

+ (void)load
{
  // The pod copies fonts/*.ttf into TenteyFonts.bundle inside the app.
  NSURL *bundleURL = [[NSBundle bundleForClass:self] URLForResource:@"TenteyFonts" withExtension:@"bundle"];
  if (!bundleURL) {
    bundleURL = [[NSBundle mainBundle] URLForResource:@"TenteyFonts" withExtension:@"bundle"];
  }
  NSBundle *fonts = bundleURL ? [NSBundle bundleWithURL:bundleURL] : nil;
  for (NSURL *url in [fonts URLsForResourcesWithExtension:@"ttf" subdirectory:nil] ?: @[]) {
    CFErrorRef error = NULL;
    if (!CTFontManagerRegisterFontsForURL((__bridge CFURLRef)url, kCTFontManagerScopeProcess, &error) && error) {
      CFRelease(error);
    }
  }
}

#pragma mark - Keychain

- (dispatch_queue_t)methodQueue
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    queue = dispatch_queue_create("xyz.tentey.securestore", DISPATCH_QUEUE_SERIAL);
  });
  return queue;
}

// The data protection keychain needs a signed build with a team. An unsigned local build
// ("Sign to Run Locally") falls back to the login keychain.
static BOOL UseDataProtectionKeychain(void)
{
  static BOOL usable;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSDictionary *probe = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : kService,
      (__bridge id)kSecAttrAccount : @"tentey.probe",
      (__bridge id)kSecUseDataProtectionKeychain : @YES,
      (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne,
    };
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)probe, NULL);
    usable = status != errSecMissingEntitlement;
  });
  return usable;
}

static NSMutableDictionary *QueryFor(NSString *key)
{
  NSMutableDictionary *query = [@{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : kService,
    (__bridge id)kSecAttrAccount : key,
  } mutableCopy];
  if (UseDataProtectionKeychain()) {
    query[(__bridge id)kSecUseDataProtectionKeychain] = @YES;
  }
  return query;
}

static NSString *Describe(OSStatus status)
{
  NSString *message = CFBridgingRelease(SecCopyErrorMessageString(status, NULL));
  return message ?: [NSString stringWithFormat:@"Keychain error %d", (int)status];
}

RCT_EXPORT_METHOD(getItem : (NSString *)key resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  NSMutableDictionary *query = QueryFor(key);
  query[(__bridge id)kSecReturnData] = @YES;
  query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
  if (status == errSecItemNotFound) {
    resolve([NSNull null]);
    return;
  }
  if (status != errSecSuccess) {
    reject(@"keychain", Describe(status), nil);
    return;
  }
  NSData *data = CFBridgingRelease(result);
  resolve([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: [NSNull null]);
}

RCT_EXPORT_METHOD(setItem
                  : (NSString *)key value
                  : (NSString *)value resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject)
{
  NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
  NSMutableDictionary *query = QueryFor(key);
  OSStatus status = SecItemUpdate(
      (__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef) @{(__bridge id)kSecValueData : data});
  if (status == errSecItemNotFound) {
    query[(__bridge id)kSecValueData] = data;
    if (UseDataProtectionKeychain()) {
      query[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    }
    status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
  }
  if (status != errSecSuccess) {
    reject(@"keychain", Describe(status), nil);
    return;
  }
  resolve(nil);
}

RCT_EXPORT_METHOD(removeItem : (NSString *)key resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  OSStatus status = SecItemDelete((__bridge CFDictionaryRef)QueryFor(key));
  if (status != errSecSuccess && status != errSecItemNotFound) {
    reject(@"keychain", Describe(status), nil);
    return;
  }
  resolve(nil);
}

@end
