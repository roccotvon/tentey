#pragma once

// Tentey's session store on Windows: the Windows Credential Locker (PasswordVault), which keeps
// secrets per Windows user, encrypted, and out of the app's files. Compiled into the app project
// (windows/Tentey/Tentey.cpp includes this file); AddAttributedModules registers it.

#include "NativeModules.h"

#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Security.Credentials.h>

namespace TenteyNative {

REACT_MODULE(TenteySecureStore, L"TenteySecureStore")
struct TenteySecureStore {
  using JSValue = winrt::Microsoft::ReactNative::JSValue;
  template <typename T>
  using Promise = winrt::Microsoft::ReactNative::ReactPromise<T>;

  static constexpr wchar_t const *Resource = L"xyz.tentey.desktop";

  REACT_METHOD(GetItem, L"getItem")
  void GetItem(std::string key, Promise<JSValue> &&result) noexcept {
    try {
      auto credential = Find(key);
      if (!credential) {
        result.Resolve(JSValue{nullptr});
        return;
      }
      credential.RetrievePassword();
      result.Resolve(JSValue{winrt::to_string(credential.Password())});
    } catch (winrt::hresult_error const &e) {
      result.Reject(e.message().c_str());
    }
  }

  REACT_METHOD(SetItem, L"setItem")
  void SetItem(std::string key, std::string value, Promise<void> &&result) noexcept {
    try {
      winrt::Windows::Security::Credentials::PasswordVault vault;
      if (auto old = Find(key)) {
        vault.Remove(old);
      }
      if (!value.empty()) {
        vault.Add(winrt::Windows::Security::Credentials::PasswordCredential(
            Resource, winrt::to_hstring(key), winrt::to_hstring(value)));
      }
      result.Resolve();
    } catch (winrt::hresult_error const &e) {
      result.Reject(e.message().c_str());
    }
  }

  REACT_METHOD(RemoveItem, L"removeItem")
  void RemoveItem(std::string key, Promise<void> &&result) noexcept {
    try {
      if (auto old = Find(key)) {
        winrt::Windows::Security::Credentials::PasswordVault().Remove(old);
      }
      result.Resolve();
    } catch (winrt::hresult_error const &e) {
      result.Reject(e.message().c_str());
    }
  }

 private:
  // Retrieve throws when nothing is stored; that just means "none".
  static winrt::Windows::Security::Credentials::PasswordCredential Find(std::string const &key) noexcept {
    try {
      return winrt::Windows::Security::Credentials::PasswordVault().Retrieve(Resource, winrt::to_hstring(key));
    } catch (...) {
      return nullptr;
    }
  }
};

} // namespace TenteyNative
