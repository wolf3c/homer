#import <objc/runtime.h>
#define main desktop_update_main
#include "../../packaging/macos/DesktopUpdate.m"
#undef main

@interface FixtureItem : NSObject
@property NSString *versionString;
@property NSString *displayVersionString;
@property NSURL *fileURL;
@end
@implementation FixtureItem
- (BOOL)isInformationOnlyUpdate { return NO; }
- (NSString *)installationType { return @"application"; }
@end

@interface StagedState : NSObject
@end
@implementation StagedState
- (SPUUserUpdateStage)stage { return SPUUserUpdateStageInstalling; }
@end

int main(void) {
    @autoreleasepool {
        // Replace only the standard driver's final UI entry point. Sparkle and the
        // production subclass are linked as usual, with no app or updater launched.
        __block unsigned int standardCalls = 0;
        Method show = class_getInstanceMethod(SPUStandardUserDriver.class,
            @selector(showUpdateFoundWithAppcastItem:state:reply:));
        assert(show != NULL);
        method_setImplementation(show, imp_implementationWithBlock(
            ^(id driver, SUAppcastItem *item, SPUUserUpdateState *state, void (^reply)(SPUUserUpdateChoice)) {
                assert(state.stage == SPUUserUpdateStageInstalling);
                standardCalls++;
                reply(SPUUserUpdateChoiceInstall);
            }));
        HomerUpdateDriver *driver = [HomerUpdateDriver alloc];
        driver.expectedVersion = @"1.2.4";
        driver.expectedBuild = @"301";
        SPUUserUpdateState *staged = (SPUUserUpdateState *)[StagedState new];
        FixtureItem *item = [FixtureItem new];
#if defined(__arm64__)
        NSString *arch = @"arm64", *otherArch = @"x64";
#else
        NSString *arch = @"x64", *otherArch = @"arm64";
#endif
        NSString *asset = @"https://github.com/wolf3c/homer/releases/download/v%@/Homer-mac-%@.zip";
        __block SPUUserUpdateChoice choice;
        void (^present)(void) = ^{
            choice = -1;
            [driver showUpdateFoundWithAppcastItem:(SUAppcastItem *)item state:staged
                                             reply:^(SPUUserUpdateChoice result) { choice = result; }];
        };
        item.displayVersionString = @"1.2.3";
        item.versionString = @"300";
        item.fileURL = [NSURL URLWithString:[NSString stringWithFormat:asset, item.displayVersionString, arch]];
        present();
        assert(choice == SPUUserUpdateChoiceDismiss && !driver.matchedCandidate && standardCalls == 0);

        item.displayVersionString = driver.expectedVersion;
        item.fileURL = [NSURL URLWithString:[NSString stringWithFormat:asset, item.displayVersionString, arch]];
        present();
        assert(choice == SPUUserUpdateChoiceDismiss && !driver.matchedCandidate && standardCalls == 0);

        item.versionString = driver.expectedBuild;
        item.fileURL = [NSURL URLWithString:[NSString stringWithFormat:asset, item.displayVersionString, otherArch]];
        present();
        assert(choice == SPUUserUpdateChoiceDismiss && !driver.matchedCandidate && standardCalls == 0);

        item.fileURL = [NSURL URLWithString:[NSString stringWithFormat:asset, item.displayVersionString, arch]];
        present();
        assert(choice == SPUUserUpdateChoiceInstall && driver.matchedCandidate && standardCalls == 1);
    }
    return 0;
}
