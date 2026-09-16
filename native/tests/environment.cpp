#include "environment.h"
#include <iostream>

int main(int argc, char** argv) {
    if (argc != 2) return 1;
    const std::string scenario = argv[1];
    try {
        const auto values = buck5::readLaunchEnvironment();
        if (scenario == "empty") return values.empty() ? 0 : 2;
        if (scenario == "oversize") return 3;
        const std::vector<std::pair<std::string, std::string>> expected = {
            {"BUCK5_DAEMON_HOST", "http://localhost:49356"},
            {"BUCK5_BRIDGE_URL", "ws://localhost:49341"},
            {"BUCK_SOFTWARE_ID", "493374941"},
            {"BUCK_PROJECT", "POST_SANDBOX"},
            {"BUCK_PROJECT_ID", "493268704"},
            {"BUCK5_PROJECT_ID", "493268704"},
        };
        if (values != expected) return 4;
    } catch (const std::runtime_error&) {
        return scenario == "oversize" ? 0 : 5;
    }
    std::cout << "Native launch environment checks passed\n";
    return 0;
}
