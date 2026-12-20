#import "AppDelegate.h"
#import "JairaHost.h"

#import <RCTDefaultReactNativeFactoryDelegate.h>
#import <RCTReactNativeFactory.h>
#import <React/RCTBundleURLProvider.h>
#import <React/RCTViewComponentView.h>
#import <ReactAppDependencyProvider/RCTAppDependencyProvider.h>

/**
 * Where the window's script comes from: the bundle the app carries (`main.jsbundle`, a release's and
 * `npm run app:mac`'s), else Metro (`npm run dev:mac`), which a build made without one loads from.
 */
@interface JairaReactDelegate : RCTDefaultReactNativeFactoryDelegate
@end

@implementation JairaReactDelegate

- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge {
  return [self bundleURL];
}

- (NSURL *)bundleURL {
  NSURL *carried = [NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"];
  if (carried != nil) return carried;
  return [RCTBundleURLProvider.sharedSettings jsBundleURLForBundleRoot:@"index"];
}

@end

// The view the app's script hears the whole window's keys on (`src/MacApp.tsx`, its root's `nativeID`).
static NSString *const kJairaWindowKeys = @"jaira-window-keys";

static NSView *JairaViewWithNativeId(NSView *view, NSString *nativeId) {
  if ([view isKindOfClass:RCTViewComponentView.class] && [((RCTViewComponentView *)view).nativeId isEqualToString:nativeId]) {
    return view;
  }
  for (NSView *child in view.subviews) {
    NSView *found = JairaViewWithNativeId(child, nativeId);
    if (found != nil) return found;
  }
  return nil;
}

// The window: a key that no view took is handed to the app's root, so the script hears every key the
// window does (a menu's Escape, the arrows of a list) wherever the focus is — none at all after the
// control that had it was taken away, or before anything was pressed. React Native for macOS raises a
// key only from the view that has the focus, and without one the key ended at the window, unheard.
@interface JairaWindow : NSWindow
@end

@implementation JairaWindow {
  BOOL _handing;
  __weak NSView *_keys;
  BOOL _secondary;
}

static NSEvent *JairaAsButton(NSEvent *event, NSEventType type) {
  return [NSEvent mouseEventWithType:type
                            location:event.locationInWindow
                       modifierFlags:event.modifierFlags & ~NSEventModifierFlagControl
                           timestamp:event.timestamp
                        windowNumber:event.windowNumber
                             context:nil
                         eventNumber:event.eventNumber
                          clickCount:event.clickCount
                            pressure:event.pressure];
}

// Control with a click is the Mac's right button: a press in the content with Control held goes on as
// the right button's, to its release, so it opens the menu a right-click does and is no press of its
// own. (React Native for macOS presses with Control held as with any click, and says `ctrlKey` — which
// the app's script reads as Windows' Ctrl+click, the Mac's ⌘-click.)
- (void)sendEvent:(NSEvent *)event {
  switch (event.type) {
    case NSEventTypeLeftMouseDown: {
      NSEventModifierFlags held = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
      _secondary = (held & NSEventModifierFlagControl) != 0 && (held & NSEventModifierFlagCommand) == 0 && NSPointInRect(event.locationInWindow, self.contentLayoutRect);
      if (_secondary) {
        [super sendEvent:JairaAsButton(event, NSEventTypeRightMouseDown)];
        return;
      }
      break;
    }
    case NSEventTypeLeftMouseDragged:
      if (_secondary) {
        [super sendEvent:JairaAsButton(event, NSEventTypeRightMouseDragged)];
        return;
      }
      break;
    case NSEventTypeLeftMouseUp:
      if (_secondary) {
        _secondary = NO;
        [super sendEvent:JairaAsButton(event, NSEventTypeRightMouseUp)];
        return;
      }
      break;
    default:
      break;
  }
  [super sendEvent:event];
}

- (void)keyDown:(NSEvent *)event {
  // The root let it go on up to here again: it ends, without the beep a window gives a key it has no use for.
  if (_handing) return;
  if (_keys.window != self) _keys = JairaViewWithNativeId(self.contentView, kJairaWindowKeys);
  if (_keys == nil) {
    [super keyDown:event];
    return;
  }
  _handing = YES;
  // A key that came up through the root was raised there already, and is raised once (the view sees to that).
  [_keys keyDown:event];
  _handing = NO;
}

@end

@implementation AppDelegate {
  NSWindow *_window;
  JairaReactDelegate *_reactDelegate;
  RCTReactNativeFactory *_factory;
  dispatch_source_t _asked;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  // One window, with no tabs of the system's: none of its tab commands in the View menu.
  NSWindow.allowsAutomaticWindowTabbing = NO;
  NSApp.mainMenu = [self menus];

  _reactDelegate = [JairaReactDelegate new];
  _reactDelegate.dependencyProvider = [RCTAppDependencyProvider new];
  _factory = [[RCTReactNativeFactory alloc] initWithDelegate:_reactDelegate];

  // The name the script registers (`index.js`, `AppRegistry.registerComponent`).
  NSView *root = [_factory.rootViewFactory viewWithModuleName:@"JaiRA"];

  _window = [[JairaWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1440, 900)
                                        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                          backing:NSBackingStoreBuffered
                                            defer:NO];
  _window.title = @"JaiRA";
  _window.releasedWhenClosed = NO;
  _window.minSize = NSMakeSize(640, 420);
  _window.delegate = self;
  _window.contentView = root;
  [_window center];
  // Where the person left it, when they have moved or sized it before.
  [_window setFrameAutosaveName:@"JaiRAMainWindow"];
  [_window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];

  // Asked to end from outside (`kill`, a script, the release's smoke test: `scripts/dist.mjs`) is the
  // person's Quit: the guard has its say, and a server this window started is stopped with it. Taken as
  // a signal would be, the process would end where it stood and leave that server running.
  signal(SIGTERM, SIG_IGN);
  _asked = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGTERM, 0, dispatch_get_main_queue());
  dispatch_source_set_event_handler(_asked, ^{
    [NSApp terminate:nil];
  });
  dispatch_resume(_asked);

#if DEBUG
  [[NSDistributedNotificationCenter defaultCenter] addObserver:self
                                                      selector:@selector(devKey:)
                                                          name:@"com.mistlabs.jaira.mac.devKey"
                                                        object:nil
                                            suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
#endif
}

#if DEBUG
// A development build only: a key handed to the window as the keyboard's own would be, named by a
// notification (`<key code>[+shift][+cmd][+ctrl][+alt]`, as `36+shift` for Shift+Return), or a click of
// the right button (`rclick:<x>,<y>`, from the top left of the window's content), a click with Control
// held (`ctrlclick:<x>,<y>`), files dropped at a point (`drop:<x>,<y>,<path>[,<path>…]`), or which view
// a drag of files would go to there, logged (`droptarget:<x>,<y>`). What a key or a
// right-click does in the window can then be checked from a script while the window stands behind the
// others, where the keyboard and the pointer are somebody else's. (A view reads where the pointer is
// from the pointer itself, so a menu such a click opens is not placed where the click was said to be.)
//
//   osascript -l JavaScript -e 'ObjC.import("Foundation"); $.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately("com.mistlabs.jaira.mac.devKey", "36+shift", $(), true)'
- (void)devKey:(NSNotification *)note {
  NSString *spec = [note.object isKindOfClass:NSString.class] ? (NSString *)note.object : @"";
  if ([spec hasPrefix:@"rclick:"]) {
    NSArray<NSString *> *at = [[spec substringFromIndex:7] componentsSeparatedByString:@","];
    NSPoint point = NSMakePoint(at.firstObject.doubleValue, NSHeight(_window.contentView.frame) - at.lastObject.doubleValue);
    for (NSNumber *type in @[@(NSEventTypeRightMouseDown), @(NSEventTypeRightMouseUp)]) {
      NSEvent *event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue
                                          location:point
                                     modifierFlags:0
                                         timestamp:NSProcessInfo.processInfo.systemUptime
                                      windowNumber:_window.windowNumber
                                           context:nil
                                       eventNumber:0
                                        clickCount:1
                                          pressure:1];
      [_window sendEvent:event];
    }
    return;
  }
  if ([spec hasPrefix:@"ctrlclick:"]) {
    NSArray<NSString *> *at = [[spec substringFromIndex:10] componentsSeparatedByString:@","];
    NSPoint point = NSMakePoint(at.firstObject.doubleValue, NSHeight(_window.contentView.frame) - at.lastObject.doubleValue);
    for (NSNumber *type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      NSEvent *event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue
                                          location:point
                                     modifierFlags:NSEventModifierFlagControl
                                         timestamp:NSProcessInfo.processInfo.systemUptime
                                      windowNumber:_window.windowNumber
                                           context:nil
                                       eventNumber:0
                                        clickCount:1
                                          pressure:1];
      [_window sendEvent:event];
    }
    return;
  }
  if ([spec hasPrefix:@"droptarget:"]) {
    NSArray<NSString *> *at = [[spec substringFromIndex:11] componentsSeparatedByString:@","];
    [JairaHost logDragTargetAtX:at.firstObject.doubleValue y:at.lastObject.doubleValue];
    return;
  }
  if ([spec hasPrefix:@"drop:"]) {
    NSArray<NSString *> *said = [[spec substringFromIndex:5] componentsSeparatedByString:@","];
    if (said.count < 3) return;
    [JairaHost dropFiles:[said subarrayWithRange:NSMakeRange(2, said.count - 2)] x:said[0].doubleValue y:said[1].doubleValue];
    return;
  }
  NSArray<NSString *> *parts = [spec componentsSeparatedByString:@"+"];
  unsigned short code = (unsigned short)parts.firstObject.integerValue;
  NSEventModifierFlags flags = 0;
  if ([parts containsObject:@"shift"]) flags |= NSEventModifierFlagShift;
  if ([parts containsObject:@"cmd"]) flags |= NSEventModifierFlagCommand;
  if ([parts containsObject:@"ctrl"]) flags |= NSEventModifierFlagControl;
  if ([parts containsObject:@"alt"]) flags |= NSEventModifierFlagOption;
  NSDictionary<NSNumber *, NSString *> *named = @{@36 : @"\r", @48 : @"\t", @51 : @"\x7f", @53 : @"\x1b", @33 : @"[", @30 : @"]", @123 : @"\uF702", @124 : @"\uF703"};
  NSString *characters = named[@(code)] ?: @"";
  for (NSNumber *type in @[@(NSEventTypeKeyDown), @(NSEventTypeKeyUp)]) {
    NSEvent *event = [NSEvent keyEventWithType:(NSEventType)type.unsignedIntegerValue
                                      location:NSZeroPoint
                                 modifierFlags:flags
                                     timestamp:NSProcessInfo.processInfo.systemUptime
                                  windowNumber:_window.windowNumber
                                       context:nil
                                    characters:characters
                   charactersIgnoringModifiers:characters
                                     isARepeat:NO
                                       keyCode:code];
    // With ⌘ the menu bar has the key first, as it has the keyboard's.
    if (event.type == NSEventTypeKeyDown && (flags & NSEventModifierFlagCommand) != 0 && [NSApp.mainMenu performKeyEquivalent:event]) return;
    [_window sendEvent:event];
  }
}
#endif

// ---- Closing: the script's guard has its say first (`JairaHost`, `quit.ts`) ----

- (BOOL)windowShouldClose:(NSWindow *)sender {
  return [JairaHost windowMayClose];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
  return YES;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
  return [JairaHost appMayQuit] ? NSTerminateNow : NSTerminateCancel;
}

- (void)applicationWillTerminate:(NSNotification *)notification {
  [JairaHost runExitCommand];
}

- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app {
  return YES;
}

// ---- The menus a Mac app has: without Edit's, ⌘C, ⌘V and ⌘Z reach no text box ----

- (NSMenu *)menus {
  // The app's name as the Finder has it ("JaiRA for Mac": the program inside is `JaiRA`).
  NSString *name = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleName"] ?: NSProcessInfo.processInfo.processName;
  NSMenu *bar = [NSMenu new];

  NSMenu *app = [self menu:@"" in:bar];
  [app addItemWithTitle:[@"About " stringByAppendingString:name] action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
  [app addItem:[NSMenuItem separatorItem]];
  NSMenuItem *services = [app addItemWithTitle:@"Services" action:nil keyEquivalent:@""];
  services.submenu = [NSMenu new];
  NSApp.servicesMenu = services.submenu;
  [app addItem:[NSMenuItem separatorItem]];
  [app addItemWithTitle:[@"Hide " stringByAppendingString:name] action:@selector(hide:) keyEquivalent:@"h"];
  [app addItemWithTitle:@"Hide Others" action:@selector(hideOtherApplications:) keyEquivalent:@"h"].keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
  [app addItemWithTitle:@"Show All" action:@selector(unhideAllApplications:) keyEquivalent:@""];
  [app addItem:[NSMenuItem separatorItem]];
  [app addItemWithTitle:[@"Quit " stringByAppendingString:name] action:@selector(terminate:) keyEquivalent:@"q"];

  NSMenu *edit = [self menu:@"Edit" in:bar];
  [edit addItemWithTitle:@"Undo" action:NSSelectorFromString(@"undo:") keyEquivalent:@"z"];
  [edit addItemWithTitle:@"Redo" action:NSSelectorFromString(@"redo:") keyEquivalent:@"Z"];
  [edit addItem:[NSMenuItem separatorItem]];
  [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
  [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
  [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
  [edit addItemWithTitle:@"Delete" action:@selector(delete:) keyEquivalent:@""];
  [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];

  NSMenu *view = [self menu:@"View" in:bar];
  // The side panel's history, by the keys a Mac walks one with (Safari's, the Finder's); Windows' are Alt+← and Alt+→.
  [view addItemWithTitle:@"Back" action:@selector(goBack:) keyEquivalent:@"["];
  [view addItemWithTitle:@"Forward" action:@selector(goForward:) keyEquivalent:@"]"];
  [view addItem:[NSMenuItem separatorItem]];
  [view addItemWithTitle:@"Enter Full Screen" action:@selector(toggleFullScreen:) keyEquivalent:@"f"].keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;

  NSMenu *window = [self menu:@"Window" in:bar];
  [window addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
  [window addItemWithTitle:@"Zoom" action:@selector(performZoom:) keyEquivalent:@""];
  [window addItem:[NSMenuItem separatorItem]];
  [window addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
  NSApp.windowsMenu = window;

  return bar;
}

- (void)goBack:(id)sender {
  [JairaHost systemKey:@"ArrowLeft"];
}

- (void)goForward:(id)sender {
  [JairaHost systemKey:@"ArrowRight"];
}

- (NSMenu *)menu:(NSString *)title in:(NSMenu *)bar {
  NSMenuItem *item = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
  NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
  item.submenu = menu;
  return menu;
}

@end
