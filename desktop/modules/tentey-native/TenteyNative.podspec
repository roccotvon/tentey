require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'TenteyNative'
  s.version      = package['version']
  s.summary      = package['description']
  s.homepage     = 'https://tentey.com'
  s.license      = { :type => 'MIT' }
  s.authors      = 'Tentey'
  s.platforms    = { :osx => '14.0' }
  s.source       = { :git => 'https://github.com/roccotvon/tentey.git' }

  s.source_files = 'macos/**/*.{h,m,mm}'
  s.resource_bundles = { 'TenteyFonts' => ['fonts/*.ttf'] }
  s.frameworks   = 'Security', 'CoreText'

  # React Native's helper: adds React-Core and, on the New Architecture, the codegen pods.
  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency 'React-Core'
  end
end
