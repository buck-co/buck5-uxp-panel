#pragma once

#include <array>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace buck5 {
inline constexpr std::array<const char*, 6> launchKeys = {
    "BUCK5_DAEMON_HOST", "BUCK5_BRIDGE_URL", "BUCK_SOFTWARE_ID",
    "BUCK_PROJECT", "BUCK_PROJECT_ID", "BUCK5_PROJECT_ID"};

inline std::vector<std::pair<std::string, std::string>> readLaunchEnvironment() {
    std::vector<std::pair<std::string, std::string>> result;
    for (const auto* key : launchKeys) {
        const auto* value = std::getenv(key);
        if (value == nullptr || value[0] == '\0') continue;
        std::size_t length = 0;
        while (length <= 4096 && value[length] != '\0') ++length;
        if (length > 4096) throw std::runtime_error("BUCK5 launch variable exceeds 4096 bytes");
        result.emplace_back(key, std::string(value, length));
    }
    return result;
}
} // namespace buck5
