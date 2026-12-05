#import "AppDelegate.h"

#import <Firebase.h>
#import <React/RCTBundleURLProvider.h>
#import <ReactAppDependencyProvider/RCTAppDependencyProvider.h>

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  // Firebase must be configured before React Native starts, so the messaging
  // module has a configured app to attach to when JS asks for a push token.
  // Reads GoogleService-Info.plist from the bundle -- if that file is missing
  // from the Xcode project this throws at launch rather than failing quietly.
  [FIRApp configure];

  self.moduleName = @"BeepMyDevice";
  // The New Architecture is the only one from React Native 0.82; it finds the
  // app's codegen'd modules through this provider.
  self.dependencyProvider = [RCTAppDependencyProvider new];
  // You can add your custom initial props in the dictionary below.
  // They will be passed down to the ViewController used by React Native.
  self.initialProps = @{};

  return [super application:application didFinishLaunchingWithOptions:launchOptions];
}

- (NSURL *)bundleURL
{
#if DEBUG
  return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
#else
  return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
#endif
}

@end
