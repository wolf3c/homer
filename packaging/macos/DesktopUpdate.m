#import <AppKit/AppKit.h>
#import <Sparkle/Sparkle.h>
#include <libproc.h>

static NSBundle *targetBundle;

static BOOL matchesSelection(SUAppcastItem *item, NSString *version, NSString *build);

@interface HomerUpdateDriver : SPUStandardUserDriver
@property NSString *expectedBuild;
@property NSString *expectedVersion;
@property BOOL matchedCandidate;
@property BOOL sentQuitReceipt;
@end

@implementation HomerUpdateDriver
- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)item state:(SPUUserUpdateState *)state
                                reply:(void (^)(SPUUserUpdateChoice))reply {
    // Sparkle can resume a saved item without calling shouldProceedWithUpdate.
    self.matchedCandidate = matchesSelection(item, self.expectedVersion, self.expectedBuild);
    if (!self.matchedCandidate) {
        reply(SPUUserUpdateChoiceDismiss);
        return;
    }
    [super showUpdateFoundWithAppcastItem:item state:state reply:reply];
}

- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)terminated
                         retryTerminatingApplication:(void (^)(void))retry {
    [super showInstallingUpdateWithApplicationTerminated:terminated retryTerminatingApplication:retry];
    if (!terminated && self.matchedCandidate && !self.sentQuitReceipt) {
        self.sentQuitReceipt = YES;
        NSFileHandle *output = NSFileHandle.fileHandleWithStandardOutput;
        [output writeData:[@"install-and-relaunch\n" dataUsingEncoding:NSUTF8StringEncoding]];
        [output closeFile];
    }
}
@end

static BOOL isReleasePackage(SUAppcastItem *item) {
#if defined(__arm64__)
    NSString *archive = @"Homer-mac-arm64.zip";
#else
    NSString *archive = @"Homer-mac-x64.zip";
#endif
    NSString *base = @"https://github.com/wolf3c/homer/releases/download/";
    NSString *asset = item.fileURL.absoluteString;
    return !item.informationOnlyUpdate && [item.installationType isEqualToString:@"application"] &&
        ([asset isEqualToString:[NSString stringWithFormat:@"%@v%@/%@", base, item.displayVersionString, archive]] ||
         [asset isEqualToString:[NSString stringWithFormat:@"%@%@/%@", base, item.displayVersionString, archive]]);
}

static BOOL matchesSelection(SUAppcastItem *item, NSString *version, NSString *build) {
    return isReleasePackage(item) && [item.versionString isEqualToString:build] &&
        [item.displayVersionString isEqualToString:version];
}

@interface DesktopUpdate : NSObject <NSApplicationDelegate, SPUUpdaterDelegate>
@property SPUUpdater *updater;
@property SUAppcastItem *candidate;
@property NSString *expectedBuild;
@property NSString *expectedVersion;
@end

@implementation DesktopUpdate
- (NSString *)feedURLStringForUpdater:(SPUUpdater *)updater {
    return [targetBundle objectForInfoDictionaryKey:@"SUFeedURL"];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSBundle *bundle = targetBundle;
    SPUStandardUserDriver *driver;
    if (self.expectedBuild) {
        HomerUpdateDriver *installDriver = [[HomerUpdateDriver alloc] initWithHostBundle:bundle delegate:nil];
        installDriver.expectedBuild = self.expectedBuild;
        installDriver.expectedVersion = self.expectedVersion;
        driver = installDriver;
    } else {
        driver = [[SPUStandardUserDriver alloc] initWithHostBundle:bundle delegate:nil];
    }
    self.updater = [[SPUUpdater alloc] initWithHostBundle:bundle applicationBundle:bundle userDriver:driver delegate:self];
    NSError *error;
    if (![self.updater startUpdater:&error]) {
        exit(1);
    }
    if (self.expectedBuild) {
        [self.updater checkForUpdates];
    } else {
        [self.updater checkForUpdateInformation];
    }
}

- (void)updater:(SPUUpdater *)updater didFindValidUpdate:(SUAppcastItem *)item {
    if (self.expectedBuild || item.informationOnlyUpdate) return;
    if (!isReleasePackage(item)) exit(1);
    self.candidate = item;
}

- (BOOL)updater:(SPUUpdater *)updater mayPerformUpdateCheck:(SPUUpdateCheck)check error:(NSError **)error {
    return check == (self.expectedBuild ? SPUUpdateCheckUpdates : SPUUpdateCheckUpdateInformation);
}

- (BOOL)updater:(SPUUpdater *)updater shouldProceedWithUpdate:(SUAppcastItem *)item
     updateCheck:(SPUUpdateCheck)check error:(NSError **)error {
    if (!self.expectedBuild) return YES;
    if (matchesSelection(item, self.expectedVersion, self.expectedBuild)) return YES;
    if (error) *error = [NSError errorWithDomain:@"app.homer.desktop.update" code:1
        userInfo:@{NSLocalizedDescriptionKey: @"The offered update changed. Check for updates again in Homer."}];
    return NO;
}

- (void)updater:(SPUUpdater *)updater didFinishUpdateCycleForUpdateCheck:(SPUUpdateCheck)check error:(NSError *)error {
    if (self.expectedBuild) {
        [NSApp terminate:nil];
        return;
    }
    if (error && ![error.domain isEqualToString:SUSparkleErrorDomain]) exit(1);
    if (error && error.code != SUNoUpdateError) exit(1);
    NSDictionary *result = self.candidate ?
        @{@"build": self.candidate.versionString, @"version": self.candidate.displayVersionString} : @{};
    NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    if (!json) exit(1);
    [[NSFileHandle fileHandleWithStandardOutput] writeData:json];
    [NSApp terminate:nil];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
        NSBundle *helper = NSBundle.mainBundle;
        NSURL *contents = helper.bundleURL.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent;
        targetBundle = [NSBundle bundleWithURL:contents.URLByDeletingLastPathComponent];
        NSBundle *bundle = targetBundle;
        NSURL *expected = [bundle.bundleURL URLByAppendingPathComponent:@"Contents/Helpers/HomerUpdate.app"];
        if (![helper.bundlePath.stringByResolvingSymlinksInPath isEqualToString:expected.path.stringByResolvingSymlinksInPath] ||
            ![helper.bundleIdentifier isEqualToString:@"app.homer.desktop.update"] ||
            ![bundle.bundleIdentifier isEqualToString:@"app.homer.desktop"] ||
            [[bundle objectForInfoDictionaryKey:@"SUEnableAutomaticChecks"] boolValue] ||
            [[bundle objectForInfoDictionaryKey:@"SUAllowsAutomaticUpdates"] boolValue]) return 2;
        DesktopUpdate *delegate = [DesktopUpdate new];
        if (argc == 4 && strcmp(argv[1], "--install") == 0) {
            char parentPath[PROC_PIDPATHINFO_MAXSIZE];
            NSString *hostExecutable = [bundle objectForInfoDictionaryKey:@"CFBundleExecutable"];
            if (!hostExecutable.length) return 2;
            NSString *hostPath = [[bundle.bundlePath stringByAppendingPathComponent:@"Contents/MacOS"]
                stringByAppendingPathComponent:hostExecutable].stringByResolvingSymlinksInPath;
            if (proc_pidpath(getppid(), parentPath, sizeof(parentPath)) <= 0 ||
                ![[NSFileManager.defaultManager stringWithFileSystemRepresentation:parentPath length:strlen(parentPath)].stringByResolvingSymlinksInPath
                   isEqualToString:hostPath]) return 2;
            delegate.expectedVersion = arguments[2];
            delegate.expectedBuild = arguments[3];
        } else if (argc != 2 || strcmp(argv[1], "--probe") != 0) {
            return 2;
        }
        [NSApplication.sharedApplication setActivationPolicy:delegate.expectedBuild ?
            NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyProhibited];
        NSApp.delegate = delegate;
        [NSApp run];
    }
    return 0;
}
