#import <AppKit/AppKit.h>
#import <React/RCTBridgeModule.h>

/**
 * The window's own native module: what macOS gives the JaiRA window that React Native does not, by the
 * names JaiRA for Windows' module answers to (`packages/windows/windows/JaiRA/JairaHost.h`), so the
 * window's script is one script (`packages/macos/src/host.ts`).
 */
@interface JairaHost : NSObject <RCTBridgeModule>

/** A close of the window (its button, ⌘W): whether it may go now. NO while the script guards it, which is then told. */
+ (BOOL)windowMayClose;

/** A quit of the app (⌘Q, the Dock): the same question. */
+ (BOOL)appMayQuit;

/** What was asked to run once the app has gone (`setExitCommand`), run now: the app is ending. */
+ (void)runExitCommand;

/** A key the menu bar took, said to the script as the window's own (`jairaSystemKey`, as JaiRA for Windows says a key pressed with Alt): `ArrowLeft` is back, `ArrowRight` forward. */
+ (void)systemKey:(NSString *)key;

/** Files as if dropped at a point of the window's content (from its top left), for a development check. NO before the script asked for drops (`enableFileDrop`). */
+ (BOOL)dropFiles:(NSArray<NSString *> *)paths x:(double)x y:(double)y;

#if DEBUG
/** Logs which view AppKit would hand a drag of files to at a point of the content, for a development check. */
+ (void)logDragTargetAtX:(double)x y:(double)y;
#endif

@end
