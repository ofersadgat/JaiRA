#import <CommonCrypto/CommonDigest.h>
#import "JairaHost.h"

#import <React/RCTConvert.h>
#import <React/RCTUtils.h>

#include <arpa/inet.h>
#include <atomic>
#include <mutex>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

/**
 * What outlives a reload of the window's script: the module is made again with each reload, and these
 * are the window's own (whether this window started its server, what runs once it has closed, the
 * guard on its closing).
 */
static std::atomic<bool> g_startedServer{false};
static std::atomic<bool> g_closeGuarded{false};
static std::atomic<bool> g_closeAllowed{false};
static std::atomic<bool> g_windowFocused{true};
/** When a close was asked of the script and not yet heard by it (seconds since 1970; 0: none waits). */
static std::atomic<double> g_closeAskedAt{0};
static NSString *g_exitCommand = @"";
static __weak JairaHost *g_current = nil;
static NSAlert *g_choice = nil;

/** A script that has not heard a close within this long is taken for stuck, and the close goes through. */
static const double CLOSE_HEARD_WITHIN = 3.0;
/** No frame the engine sends is larger (a frame's length is four bytes; this refuses a stream that is not frames). */
static const uint32_t MAX_FRAME = 512u * 1024u * 1024u;

static NSString *LogPath(void) {
  return [NSTemporaryDirectory() stringByAppendingPathComponent:@"jaira-macos.log"];
}

static void LogLine(NSString *line) {
  static dispatch_queue_t queue;
  static NSDateFormatter *stamp;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    queue = dispatch_queue_create("ai.jaira.host.log", DISPATCH_QUEUE_SERIAL);
    stamp = [NSDateFormatter new];
    stamp.dateFormat = @"yyyy-MM-dd HH:mm:ss.SSS";
  });
  NSDate *now = [NSDate date];
  dispatch_async(queue, ^{
    NSData *bytes = [[NSString stringWithFormat:@"%@ %@\n", [stamp stringFromDate:now], line] dataUsingEncoding:NSUTF8StringEncoding];
    NSString *path = LogPath();
    NSFileHandle *file = [NSFileHandle fileHandleForWritingAtPath:path];
    if (file == nil) {
      [bytes writeToFile:path atomically:NO];
      return;
    }
    @try {
      [file seekToEndOfFile];
      [file writeData:bytes];
    } @catch (NSException *) {
      // A log must not become the failure.
    }
    [file closeFile];
  });
}

static NSWindow *MainWindow(void) {
  NSWindow *main = NSApp.mainWindow;
  if (main != nil) return main;
  for (NSWindow *window in NSApp.windows) {
    if (![window isKindOfClass:[NSPanel class]] && window.contentView != nil) return window;
  }
  return nil;
}

/** A command line run by the shell, as the script wrote it: the person's environment, `cwd` when it is a folder. */
static NSTask *ShellTask(NSString *commandLine, NSString *cwd) {
  NSTask *task = [NSTask new];
  task.executableURL = [NSURL fileURLWithPath:@"/bin/sh"];
  task.arguments = @[@"-c", commandLine];
  BOOL isDir = NO;
  if (cwd.length > 0 && [NSFileManager.defaultManager fileExistsAtPath:cwd isDirectory:&isDir] && isDir) task.currentDirectoryURL = [NSURL fileURLWithPath:cwd];
  return task;
}

@interface JairaHost ()
/** An event for the script (`DeviceEventEmitter`); nothing once the script has gone. */
- (void)emit:(NSString *)name body:(id)body;
@end

// A picture goes whole, in base64, up to what the engine keeps one of (JaiRA for Windows' `MAX_PICTURE`).
static const NSInteger MAX_PICTURE = 30 * 1024 * 1024;
static BOOL IsPicture(NSURL *url) {
  return [@[@"png", @"jpg", @"jpeg", @"gif", @"webp", @"avif", @"bmp"] containsObject:url.pathExtension.lowercaseString];
}

/** The files as the script takes them: each one's name and size, its text when it is text no longer than `maxText`, and a picture's `data`. */
static NSString *FilesJson(NSArray<NSURL *> *urls, NSInteger maxText) {
  NSMutableArray *files = [NSMutableArray new];
  for (NSURL *url in urls) {
    NSNumber *size = nil;
    [url getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
    NSMutableDictionary *file = [@{@"name": url.lastPathComponent ?: @"", @"size": size ?: @0} mutableCopy];
    if (IsPicture(url)) {
      NSData *data = size != nil && size.integerValue <= MAX_PICTURE ? [NSData dataWithContentsOfURL:url] : nil;
      if (data.length > 0) file[@"data"] = [data base64EncodedStringWithOptions:0];
    } else if (size != nil && size.integerValue <= maxText) {
      NSData *data = [NSData dataWithContentsOfURL:url];
      NSString *text = data == nil ? nil : [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
      if (text != nil) file[@"text"] = text;
    }
    [files addObject:file];
  }
  NSData *json = [NSJSONSerialization dataWithJSONObject:files options:0 error:nil];
  return [[NSString alloc] initWithData:json ?: [NSData data] encoding:NSUTF8StringEncoding] ?: @"[]";
}

// What a dropped file's text may be at most, as JaiRA for Windows' drop and the composer's own picker have it.
static const NSInteger MAX_DROP_TEXT = 200000;

/**
 * Files dragged onto the window (JaiRA for Windows' `FileDropTarget`): where the drag is while it moves
 * (`jairaFileDrag`, `{ phase: "over" | "leave", x, y }` from the top left of the window's content) and
 * what was dropped (`jairaFileDrop`, `{ x, y, files }`, `files` as `FilesJson`'s, read off the main
 * thread). The script says which part of the window takes it (`useFileDropZone`, desktop.windows.ts).
 *
 * A view over the whole content, so a drag over a text box or a web view comes here as one over anything
 * else does: AppKit hands a drag to the topmost view that asked for its kind, and this one asks for
 * files only. It is no part of the window to the pointer (`hitTest:`), which goes on to what is under it.
 */
@interface JairaDropView : NSView
@end

@implementation JairaDropView {
  BOOL _files;
  NSPoint _last;
}

- (BOOL)isFlipped {
  return YES;
}

- (NSView *)hitTest:(NSPoint)point {
  return nil;
}

- (NSPoint)where:(id<NSDraggingInfo>)sender {
  return [self convertPoint:sender.draggingLocation fromView:nil];
}

- (void)tell:(NSString *)phase at:(NSPoint)at {
  [g_current emit:@"jairaFileDrag" body:@{@"phase": phase, @"x": @(at.x), @"y": @(at.y)}];
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  _files = [sender.draggingPasteboard canReadObjectForClasses:@[NSURL.class] options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
  _last = [self where:sender];
  if (_files) [self tell:@"over" at:_last];
  return _files ? NSDragOperationCopy : NSDragOperationNone;
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
  NSPoint at = [self where:sender];
  if (_files && !NSEqualPoints(at, _last)) [self tell:@"over" at:at];
  _last = at;
  return _files ? NSDragOperationCopy : NSDragOperationNone;
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
  if (_files) [self tell:@"leave" at:_last];
  _files = NO;
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  if (!_files) return NO;
  _files = NO;
  NSArray<NSURL *> *dropped = [sender.draggingPasteboard readObjectsForClasses:@[NSURL.class] options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}] ?: @[];
  [self drop:dropped at:[self where:sender]];
  return YES;
}

/** The drop itself, said to the script: the files among `dropped` (a folder is not a file to attach). */
- (void)drop:(NSArray<NSURL *> *)dropped at:(NSPoint)at {
  NSMutableArray<NSURL *> *files = [NSMutableArray new];
  for (NSURL *url in dropped) {
    NSNumber *folder = nil;
    [url getResourceValue:&folder forKey:NSURLIsDirectoryKey error:nil];
    if (!folder.boolValue) [files addObject:url];
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    [g_current emit:@"jairaFileDrop" body:@{@"x": @(at.x), @"y": @(at.y), @"files": FilesJson(files, MAX_DROP_TEXT)}];
  });
}

@end

static __weak JairaDropView *g_drop = nil;

/**
 * One download (`downloadFile`): the bytes written to the file as they come and hashed on the way, so
 * what is said of the file (its SHA-512) is of the bytes that were written. Written beside its place
 * and moved there whole: a download that ended early leaves nothing by the name.
 */
@interface JairaDownload : NSObject <NSURLSessionDataDelegate>
@property(nonatomic, copy) NSString *path;
@property(nonatomic, copy) void (^progress)(long long done, long long total);
@property(nonatomic, copy) void (^ended)(NSString *sha512, NSString *failure);
@end

@implementation JairaDownload {
  CC_SHA512_CTX _hash;
  NSFileHandle *_file;
  NSString *_part;
  long long _done;
  long long _total;
  long long _said;
  NSString *_failure;
}

- (BOOL)open {
  CC_SHA512_Init(&_hash);
  _part = [self.path stringByAppendingString:@".part"];
  NSFileManager *files = NSFileManager.defaultManager;
  [files createDirectoryAtPath:self.path.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
  [files removeItemAtPath:_part error:nil];
  if (![files createFileAtPath:_part contents:nil attributes:nil]) return NO;
  _file = [NSFileHandle fileHandleForWritingAtPath:_part];
  return _file != nil;
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  NSInteger status = [response isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)response).statusCode : 200;
  if (status < 200 || status >= 300) {
    _failure = [NSString stringWithFormat:@"the download answered HTTP %ld", (long)status];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  _total = response.expectedContentLength;
  completionHandler(NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
  if (_failure != nil) return;
  __block BOOL wrote = YES;
  [data enumerateByteRangesUsingBlock:^(const void *bytes, NSRange range, BOOL *stop) {
    CC_SHA512_Update(&self->_hash, bytes, (CC_LONG)range.length);
    NSError *error = nil;
    if (![self->_file writeData:[NSData dataWithBytesNoCopy:(void *)bytes length:range.length freeWhenDone:NO] error:&error]) {
      wrote = NO;
      *stop = YES;
    }
  }];
  if (!wrote) {
    _failure = @"the download could not be written (is the disk full?)";
    [task cancel];
    return;
  }
  _done += (long long)data.length;
  // Said as it grows by a hundredth, or by a megabyte where the size was not given.
  long long step = _total > 0 ? MAX(_total / 100, 1) : 1 << 20;
  if (_done - _said >= step) {
    _said = _done;
    if (self.progress != nil) self.progress(_done, _total);
  }
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  [_file closeFile];
  NSFileManager *files = NSFileManager.defaultManager;
  NSString *failure = _failure ?: error.localizedDescription;
  if (failure == nil) {
    [files removeItemAtPath:self.path error:nil];
    NSError *moved = nil;
    if (![files moveItemAtPath:_part toPath:self.path error:&moved]) failure = moved.localizedDescription ?: @"the download could not be put in its place";
  }
  if (failure != nil) {
    [files removeItemAtPath:_part error:nil];
    self.ended(nil, failure);
    return;
  }
  if (self.progress != nil) self.progress(_done, _total > 0 ? _total : _done);
  unsigned char digest[CC_SHA512_DIGEST_LENGTH];
  CC_SHA512_Final(digest, &_hash);
  self.ended([[NSData dataWithBytes:digest length:sizeof(digest)] base64EncodedStringWithOptions:0], nil);
}

@end

/** One of the module's pipes: the engine's Unix socket, and the lock its writes take turns under. */
@interface JairaPipe : NSObject {
 @public
  int fd;
  std::mutex writing;
  std::atomic<bool> closedHere;
}
@end
@implementation JairaPipe
@end

@implementation JairaHost {
  NSMutableDictionary<NSNumber *, JairaPipe *> *_pipes;
  std::mutex _pipesLock;
  int _nextPipe;
  dispatch_queue_t _work;
  std::atomic<bool> _invalidated;
}

@synthesize callableJSModules = _callableJSModules;

RCT_EXPORT_MODULE(JairaHost)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

- (instancetype)init {
  if ((self = [super init])) {
    _pipes = [NSMutableDictionary new];
    _nextPipe = 0;
    _work = dispatch_queue_create("ai.jaira.host.work", DISPATCH_QUEUE_CONCURRENT);
    g_current = self;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(focusChanged:) name:NSApplicationDidBecomeActiveNotification object:nil];
    [center addObserver:self selector:@selector(focusChanged:) name:NSApplicationDidResignActiveNotification object:nil];
  }
  return self;
}

- (dispatch_queue_t)methodQueue {
  return _work;
}

- (void)invalidate {
  _invalidated = true;
  [NSNotificationCenter.defaultCenter removeObserver:self];
  // The script that held these has gone (a reload): its pipes go with it.
  std::lock_guard<std::mutex> lock(_pipesLock);
  for (JairaPipe *pipe in _pipes.allValues) {
    pipe->closedHere = true;
    shutdown(pipe->fd, SHUT_RDWR);
  }
}

- (void)emit:(NSString *)name body:(id)body {
  if (_invalidated) return;
  [_callableJSModules invokeModule:@"RCTDeviceEventEmitter" method:@"emit" withArgs:body != nil ? @[name, body] : @[name]];
}

- (void)focusChanged:(NSNotification *)notification {
  BOOL focused = NSApp.isActive;
  if (g_windowFocused.exchange(focused) == focused) return;
  [self emit:@"jairaWindowFocus" body:@{@"focused": @(focused)}];
}

// ---- Closing (the quit guard's) ----

+ (BOOL)windowMayClose {
  if (!g_closeGuarded || g_closeAllowed) return YES;
  JairaHost *host = g_current;
  if (host == nil || host->_invalidated) return YES;
  double now = [NSDate date].timeIntervalSince1970;
  double asked = g_closeAskedAt.load();
  // Asked before and never heard: the script is stuck, and the person's close is not held by it.
  if (asked != 0 && now - asked > CLOSE_HEARD_WITHIN) return YES;
  if (asked == 0) g_closeAskedAt = now;
  [host emit:@"jairaCloseRequested" body:@{}];
  return NO;
}

+ (BOOL)appMayQuit {
  return [self windowMayClose];
}

+ (void)runExitCommand {
  NSString *command = g_exitCommand;
  if (command.length == 0) return;
  g_exitCommand = @"";
  LogLine([NSString stringWithFormat:@"exit: %@", command]);
  NSTask *task = ShellTask(command, NSHomeDirectory());
  task.standardInput = NSFileHandle.fileHandleWithNullDevice;
  task.standardOutput = NSFileHandle.fileHandleWithNullDevice;
  task.standardError = NSFileHandle.fileHandleWithNullDevice;
  [task launchAndReturnError:nil];
}

/** Whether closing the window waits for the script's say (`quitGuard`), from now on. */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(setCloseGuard : (BOOL)on) {
  g_closeGuarded = on;
  return @(on);
}

/** The script heard the attempt (`jairaCloseRequested`) and will answer it. */
RCT_EXPORT_METHOD(closeRequestSeen) {
  g_closeAskedAt = 0;
}

/** Close the window, let through whatever the guard said before: the app is its one window, and ends with it. */
RCT_EXPORT_METHOD(closeWindow) {
  g_closeAllowed = true;
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSApp terminate:nil];
  });
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(windowFocused) {
  return @(g_windowFocused.load());
}

RCT_EXPORT_METHOD(focusWindow) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSApp activateIgnoringOtherApps:YES];
    [MainWindow() makeKeyAndOrderFront:nil];
  });
}

/** The system's own question box, on the window: the index pressed, `cancelIndex` when it was dismissed. */
RCT_EXPORT_METHOD(askChoice : (NSString *)title message : (NSString *)message detail : (NSString *)detail buttonsJson : (NSString *)buttonsJson cancelIndex : (NSInteger)cancelIndex resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSArray *buttons = [NSJSONSerialization JSONObjectWithData:[buttonsJson dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  dispatch_async(dispatch_get_main_queue(), ^{
    NSAlert *alert = [NSAlert new];
    alert.messageText = message.length > 0 ? message : title;
    alert.informativeText = detail ?: @"";
    for (id label in [buttons isKindOfClass:[NSArray class]] ? buttons : @[]) [alert addButtonWithTitle:[label description]];
    if (alert.buttons.count == 0) [alert addButtonWithTitle:@"OK"];
    g_choice = alert;
    void (^answered)(NSModalResponse) = ^(NSModalResponse response) {
      if (g_choice == alert) g_choice = nil;
      NSInteger index = response - NSAlertFirstButtonReturn;
      resolve(@(index >= 0 && index < (NSInteger)alert.buttons.count ? index : cancelIndex));
    };
    NSWindow *window = MainWindow();
    if (window != nil) {
      [alert beginSheetModalForWindow:window completionHandler:answered];
    } else {
      answered([alert runModal]);
    }
  });
}

RCT_EXPORT_METHOD(dismissChoice) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSAlert *alert = g_choice;
    if (alert == nil) return;
    NSWindow *sheet = alert.window;
    if (sheet.sheetParent != nil) {
      [sheet.sheetParent endSheet:sheet returnCode:NSModalResponseCancel];
    } else {
      [NSApp abortModal];
    }
  });
}

// ---- The machine ----

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(homeDir) {
  return NSHomeDirectory();
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(env : (NSString *)name) {
  return NSProcessInfo.processInfo.environment[name] ?: @"";
}

/** Where the app keeps what it ships beside itself (its engine, its licences, the island pages): the bundle's resources. */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(appDir) {
  return NSBundle.mainBundle.resourcePath ?: @"";
}

/** The folder for what lasts no longer than a session (the log, a development switch). */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(tempDir) {
  NSString *dir = NSTemporaryDirectory();
  return [dir hasSuffix:@"/"] && dir.length > 1 ? [dir substringToIndex:dir.length - 1] : dir;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(userName) {
  return NSUserName();
}

/** Never a package: macOS has no MSIX. */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(packageFamily) {
  return @"";
}

RCT_EXPORT_METHOD(readTextFile : (NSString *)path resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSData *data = [NSData dataWithContentsOfFile:path];
  NSString *text = data == nil ? nil : [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  resolve(text ?: [NSNull null]);
}

/** Writes a text file (UTF-8), making its folder: whether it was written. */
RCT_EXPORT_METHOD(writeTextFile : (NSString *)path text : (NSString *)text resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  [NSFileManager.defaultManager createDirectoryAtPath:path.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
  resolve(@([text writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil]));
}

// ---- The engine's pipe: a Unix socket, its frames a four-byte big-endian length and that much UTF-8 ----

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(pipeExists : (NSString *)path) {
  struct stat info;
  return @(stat(path.fileSystemRepresentation, &info) == 0 && S_ISSOCK(info.st_mode));
}

static BOOL ReadAll(int fd, void *into, size_t length) {
  size_t got = 0;
  while (got < length) {
    ssize_t n = read(fd, (char *)into + got, length - got);
    if (n == 0) return NO;
    if (n < 0) {
      if (errno == EINTR) continue;
      return NO;
    }
    got += (size_t)n;
  }
  return YES;
}

static BOOL WriteAll(int fd, const void *from, size_t length) {
  size_t sent = 0;
  while (sent < length) {
    ssize_t n = write(fd, (const char *)from + sent, length - sent);
    if (n < 0) {
      if (errno == EINTR) continue;
      return NO;
    }
    sent += (size_t)n;
  }
  return YES;
}

RCT_EXPORT_METHOD(pipeOpen : (NSString *)path resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  struct sockaddr_un address;
  memset(&address, 0, sizeof(address));
  address.sun_family = AF_UNIX;
  const char *name = path.fileSystemRepresentation;
  if (strlen(name) >= sizeof(address.sun_path)) {
    reject(@"pipe", [NSString stringWithFormat:@"the socket's path is too long: %@", path], nil);
    return;
  }
  strlcpy(address.sun_path, name, sizeof(address.sun_path));
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) {
    reject(@"pipe", [NSString stringWithUTF8String:strerror(errno)], nil);
    return;
  }
  int on = 1;
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on));
  if (connect(fd, (struct sockaddr *)&address, sizeof(address)) != 0) {
    NSString *why = [NSString stringWithUTF8String:strerror(errno)];
    close(fd);
    reject(@"pipe", why, nil);
    return;
  }
  JairaPipe *pipe = [JairaPipe new];
  pipe->fd = fd;
  pipe->closedHere = false;
  NSNumber *id_;
  {
    std::lock_guard<std::mutex> lock(_pipesLock);
    id_ = @(++_nextPipe);
    _pipes[id_] = pipe;
  }
  resolve(id_);

  // The pipe's reader, for its life: each frame whole, as the JSON text it was sent as.
  __weak JairaHost *weak = self;
  NSThread *reader = [[NSThread alloc] initWithBlock:^{
    NSString *reason = @"the engine closed the pipe";
    for (;;) {
      uint32_t length = 0;
      if (!ReadAll(fd, &length, sizeof(length))) break;
      length = ntohl(length);
      if (length > MAX_FRAME) {
        reason = @"the pipe sent what is not a frame";
        break;
      }
      NSMutableData *frame = [NSMutableData dataWithLength:length];
      if (frame == nil || !ReadAll(fd, frame.mutableBytes, length)) break;
      NSString *text = [[NSString alloc] initWithData:frame encoding:NSUTF8StringEncoding];
      if (text == nil) continue;
      [weak emit:@"jairaPipeFrame" body:@{@"id": id_, @"data": text}];
    }
    JairaHost *host = weak;
    if (host != nil) {
      {
        std::lock_guard<std::mutex> lock(host->_pipesLock);
        [host->_pipes removeObjectForKey:id_];
      }
      [host emit:@"jairaPipeClosed" body:@{@"id": id_, @"reason": pipe->closedHere ? @"closed" : reason}];
    }
    std::lock_guard<std::mutex> lock(pipe->writing);
    close(fd);
    pipe->fd = -1;
  }];
  reader.name = @"ai.jaira.host.pipe";
  [reader start];
}

RCT_EXPORT_METHOD(pipeSend : (double)id_ text : (NSString *)text resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  JairaPipe *pipe;
  {
    std::lock_guard<std::mutex> lock(_pipesLock);
    pipe = _pipes[@((int)id_)];
  }
  if (pipe == nil) {
    reject(@"pipe", @"the pipe is closed", nil);
    return;
  }
  NSData *bytes = [text dataUsingEncoding:NSUTF8StringEncoding];
  uint32_t length = htonl((uint32_t)bytes.length);
  std::lock_guard<std::mutex> lock(pipe->writing);
  if (pipe->fd < 0 || !WriteAll(pipe->fd, &length, sizeof(length)) || !WriteAll(pipe->fd, bytes.bytes, bytes.length)) {
    reject(@"pipe", @"the pipe is closed", nil);
    return;
  }
  resolve(@YES);
}

RCT_EXPORT_METHOD(pipeClose : (double)id_) {
  JairaPipe *pipe;
  {
    std::lock_guard<std::mutex> lock(_pipesLock);
    pipe = _pipes[@((int)id_)];
  }
  if (pipe == nil) return;
  pipe->closedHere = true;
  // The reader, woken by this, closes the socket and says the pipe has closed.
  shutdown(pipe->fd, SHUT_RDWR);
}

// ---- The clipboard ----

RCT_EXPORT_METHOD(setClipboard : (NSString *)text resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    resolve(@([board setString:text forType:NSPasteboardTypeString]));
  });
}

RCT_EXPORT_METHOD(getClipboard : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    resolve([NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString] ?: @"");
  });
}

// ---- Commands ----

/** Starts a command that outlives the window (the engine): its process id. */
RCT_EXPORT_METHOD(spawnDetached : (NSString *)commandLine cwd : (NSString *)cwd resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSTask *task = ShellTask(commandLine, cwd);
  task.standardInput = NSFileHandle.fileHandleWithNullDevice;
  task.standardOutput = NSFileHandle.fileHandleWithNullDevice;
  task.standardError = NSFileHandle.fileHandleWithNullDevice;
  NSError *error = nil;
  if (![task launchAndReturnError:&error]) {
    reject(@"spawn", error.localizedDescription ?: @"the command did not start", error);
    return;
  }
  resolve(@(task.processIdentifier));
}

/** Runs a command to its end; its stderr meanwhile as `jairaCommandOutput` events (`{ id, text }`). */
RCT_EXPORT_METHOD(runCommand : (double)id_ commandLine : (NSString *)commandLine cwd : (NSString *)cwd resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSTask *task = ShellTask(commandLine, cwd);
  NSPipe *out = [NSPipe pipe];
  NSPipe *err = [NSPipe pipe];
  task.standardInput = NSFileHandle.fileHandleWithNullDevice;
  task.standardOutput = out;
  task.standardError = err;
  NSMutableData *stdoutBytes = [NSMutableData new];
  NSMutableData *stderrBytes = [NSMutableData new];
  dispatch_group_t read = dispatch_group_create();
  __weak JairaHost *weak = self;
  NSNumber *command = @((int)id_);
  dispatch_group_enter(read);
  out.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *chunk = handle.availableData;
    if (chunk.length == 0) {
      handle.readabilityHandler = nil;
      dispatch_group_leave(read);
      return;
    }
    @synchronized(stdoutBytes) {
      [stdoutBytes appendData:chunk];
    }
  };
  dispatch_group_enter(read);
  err.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *chunk = handle.availableData;
    if (chunk.length == 0) {
      handle.readabilityHandler = nil;
      dispatch_group_leave(read);
      return;
    }
    @synchronized(stderrBytes) {
      [stderrBytes appendData:chunk];
    }
    NSString *text = [[NSString alloc] initWithData:chunk encoding:NSUTF8StringEncoding];
    if (text != nil) [weak emit:@"jairaCommandOutput" body:@{@"id": command, @"text": text}];
  };
  task.terminationHandler = ^(NSTask *ended) {
    dispatch_group_notify(read, dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      resolve(@{
        @"exitCode": @(ended.terminationStatus),
        @"stdout": [[NSString alloc] initWithData:stdoutBytes encoding:NSUTF8StringEncoding] ?: @"",
        @"stderr": [[NSString alloc] initWithData:stderrBytes encoding:NSUTF8StringEncoding] ?: @"",
      });
    });
  };
  NSError *error = nil;
  if (![task launchAndReturnError:&error]) {
    out.fileHandleForReading.readabilityHandler = nil;
    err.fileHandleForReading.readabilityHandler = nil;
    reject(@"command", error.localizedDescription ?: @"the command did not start", error);
  }
}

/** What runs once the app has gone (the stop of the server this window started): "" for nothing. */
RCT_EXPORT_METHOD(setExitCommand : (NSString *)commandLine) {
  dispatch_async(dispatch_get_main_queue(), ^{
    g_exitCommand = [commandLine copy] ?: @"";
  });
}

/** That this window started its server; remembered for the window's life, across reloads of the script. */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(markStartedServer) {
  g_startedServer = true;
  return @YES;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(startedServerHere) {
  return @(g_startedServer.load());
}

// ---- The window and the shell ----

RCT_EXPORT_METHOD(setWindowTitle : (NSString *)title) {
  dispatch_async(dispatch_get_main_queue(), ^{
    MainWindow().title = title ?: @"";
  });
}

RCT_EXPORT_METHOD(log : (NSString *)line) {
  LogLine(line ?: @"");
}

/** Hermes's sampling profiler is not wired here yet: never started. */
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(jsProfile : (BOOL)start path : (NSString *)path) {
  return @NO;
}

/** A web address in the person's browser, or a file or folder in what opens it. */
RCT_EXPORT_METHOD(openExternal : (NSString *)target resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSURL *url = [target hasPrefix:@"/"] || [target hasPrefix:@"~"] ? [NSURL fileURLWithPath:target.stringByExpandingTildeInPath] : [NSURL URLWithString:target];
    resolve(@(url != nil && [NSWorkspace.sharedWorkspace openURL:url]));
  });
}

/** Asks where to save, and writes the bytes there: the file's path, null when the person changed their mind. */
RCT_EXPORT_METHOD(saveFileDialog : (NSString *)name base64 : (NSString *)base64 resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSData *bytes = [[NSData alloc] initWithBase64EncodedString:base64 options:NSDataBase64DecodingIgnoreUnknownCharacters] ?: [NSData data];
  dispatch_async(dispatch_get_main_queue(), ^{
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = name ?: @"";
    panel.canCreateDirectories = YES;
    void (^chosen)(NSModalResponse) = ^(NSModalResponse response) {
      NSURL *url = panel.URL;
      if (response != NSModalResponseOK || url == nil) {
        resolve([NSNull null]);
        return;
      }
      NSError *error = nil;
      if (![bytes writeToURL:url options:NSDataWritingAtomic error:&error]) {
        reject(@"save", error.localizedDescription ?: @"the file was not written", error);
        return;
      }
      resolve(url.path);
    };
    NSWindow *window = MainWindow();
    if (window != nil) {
      [panel beginSheetModalForWindow:window completionHandler:chosen];
    } else {
      chosen([panel runModal]);
    }
  });
}

/** The system's file dialog: what was picked, as JSON (`FilesJson`); `[]` when nothing was. */
RCT_EXPORT_METHOD(openFilesDialog : (NSInteger)maxText resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = YES;
    panel.canChooseDirectories = NO;
    panel.canChooseFiles = YES;
    void (^chosen)(NSModalResponse) = ^(NSModalResponse response) {
      NSArray<NSURL *> *urls = response == NSModalResponseOK ? panel.URLs : @[];
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        resolve(FilesJson(urls, maxText));
      });
    };
    NSWindow *window = MainWindow();
    if (window != nil) {
      [panel beginSheetModalForWindow:window completionHandler:chosen];
    } else {
      chosen([panel runModal]);
    }
  });
}

// ---- Files dragged onto the window ----

/** From now on a file dragged over the window is said to the script (`JairaDropView`). Once per window: a reload asks again. */
RCT_EXPORT_METHOD(enableFileDrop) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSView *content = MainWindow().contentView;
    if (content == nil || g_drop.superview == content) return;
    [g_drop removeFromSuperview];
    JairaDropView *drop = [[JairaDropView alloc] initWithFrame:content.bounds];
    drop.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [drop registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    [content addSubview:drop positioned:NSWindowAbove relativeTo:nil];
    g_drop = drop;
  });
}

+ (BOOL)dropFiles:(NSArray<NSString *> *)paths x:(double)x y:(double)y {
  JairaDropView *drop = g_drop;
  if (drop == nil) return NO;
  NSMutableArray<NSURL *> *urls = [NSMutableArray new];
  for (NSString *path in paths) [urls addObject:[NSURL fileURLWithPath:path]];
  // A drag is over the window before it is dropped, and the script measures its drop zones then.
  [drop tell:@"over" at:NSMakePoint(x, y)];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [drop drop:urls at:NSMakePoint(x, y)];
  });
  return YES;
}

#if DEBUG
// A development build only: which view AppKit would hand a drag of files to at a point of the content
// (from its top left), by AppKit's own search for one (a private one, asked for by name and by the
// shape it says it has, so a system that has none says so). Logged: the drop view, when files dragged
// over a text box or a web view come to it and not to the box.
+ (void)logDragTargetAtX:(double)x y:(double)y {
  JairaDropView *drop = g_drop;
  NSView *content = drop.superview;
  if (content == nil) {
    LogLine(@"drag target: the script has not asked for drops");
    return;
  }
  NSPoint inWindow = [drop convertPoint:NSMakePoint(x, y) toView:nil];
  NSView *top = content.superview ?: content;
  SEL search = NSSelectorFromString(@"_hitTest:dragTypes:");
  NSMethodSignature *shape = [top methodSignatureForSelector:search];
  if (shape == nil || shape.numberOfArguments != 4) {
    LogLine(@"drag target: AppKit has no such search here");
    return;
  }
  const char *point = [shape getArgumentTypeAtIndex:2];
  for (id types in @[[NSSet setWithObject:NSPasteboardTypeFileURL], @[NSPasteboardTypeFileURL]]) {
    @try {
      NSInvocation *call = [NSInvocation invocationWithMethodSignature:shape];
      call.selector = search;
      call.target = top;
      NSPoint at = inWindow;
      NSPoint *there = &at;
      if (point[0] == '^') {
        [call setArgument:&there atIndex:2];
      } else {
        [call setArgument:&at atIndex:2];
      }
      id kinds = types;
      [call setArgument:&kinds atIndex:3];
      [call invoke];
      __unsafe_unretained id found = nil;
      [call getReturnValue:&found];
      NSView *hit = [content hitTest:[content.superview convertPoint:inWindow fromView:nil]];
      LogLine([NSString stringWithFormat:@"drag target at %.0f,%.0f: %@ (the pointer's view there: %@)", x, y, found != nil ? NSStringFromClass([found class]) : @"none", hit != nil ? NSStringFromClass(hit.class) : @"none"]);
      return;
    } @catch (NSException *thrown) {
      LogLine([NSString stringWithFormat:@"drag target: the search threw with %@ (%@)", NSStringFromClass([types class]), thrown.reason]);
    }
  }
}
#endif

// ---- A key the menu bar took (⌘[, ⌘]), said as the window's own ----

+ (void)systemKey:(NSString *)key {
  LogLine([@"menu: a key for the window, " stringByAppendingString:key]);
  [g_current emit:@"jairaSystemKey" body:@{@"key": key, @"shiftKey": @NO, @"ctrlKey": @NO}];
}

// ---- A download (an update's) ----

/**
 * Downloads `url` to `path`, saying how far it is as `jairaDownload` events (`{ id, done, total }`);
 * resolves with the file's SHA-512 in base64, as the update feed writes it.
 */
RCT_EXPORT_METHOD(downloadFile : (double)id_ url : (NSString *)url path : (NSString *)path resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  NSURL *from = [NSURL URLWithString:url];
  if (from == nil || path.length == 0) {
    reject(@"download", @"nothing to download, or nowhere to put it", nil);
    return;
  }
  JairaDownload *download = [JairaDownload new];
  download.path = path;
  if (![download open]) {
    reject(@"download", [NSString stringWithFormat:@"could not write %@", path], nil);
    return;
  }
  __weak JairaHost *weak = self;
  NSNumber *which = @((int)id_);
  download.progress = ^(long long done, long long total) {
    [weak emit:@"jairaDownload" body:@{@"id": which, @"done": @(done), @"total": @(total)}];
  };
  download.ended = ^(NSString *sha512, NSString *failure) {
    if (failure != nil) {
      reject(@"download", failure, nil);
    } else {
      resolve(sha512);
    }
  };
  NSURLSessionConfiguration *plain = NSURLSessionConfiguration.ephemeralSessionConfiguration;
  plain.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
  // The session keeps its delegate until it is done with its one task.
  NSURLSession *session = [NSURLSession sessionWithConfiguration:plain delegate:download delegateQueue:nil];
  [[session dataTaskWithURL:from] resume];
  [session finishTasksAndInvalidate];
}

// ---- Not on macOS yet: said, not pretended ----

RCT_EXPORT_METHOD(stagePackage : (double)id_ uri : (NSString *)uri anyVersion : (BOOL)anyVersion restart : (BOOL)restart resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  reject(@"unsupported", @"an MSIX is Windows' own", nil);
}

RCT_EXPORT_METHOD(exportPage : (NSString *)url width : (double)width height : (double)height format : (NSString *)format resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  reject(@"unsupported", @"JaiRA for Mac does not export an artboard yet", nil);
}

RCT_EXPORT_METHOD(answerArtifact : (double)id_ status : (double)status contentType : (NSString *)contentType policy : (NSString *)policy body : (NSString *)body base64 : (BOOL)base64) {
}

@end
