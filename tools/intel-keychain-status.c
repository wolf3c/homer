#include <Security/Security.h>
#include <stdio.h>

int main(int argc, const char *argv[]) {
    if (argc != 2) return 2;
    SecKeychainRef keychain = NULL;
    if (SecKeychainOpen(argv[1], &keychain) != errSecSuccess) return 3;
    SecKeychainStatus status = 0;
    OSStatus result = SecKeychainGetStatus(keychain, &status);
    CFRelease(keychain);
    if (result != errSecSuccess) return 4;
    puts((status & kSecUnlockStateStatus) ? "unlocked" : "locked");
    return 0;
}
