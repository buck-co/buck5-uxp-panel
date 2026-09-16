#include "UxpAddon.h"
#include "UxpAddonShared.h"
#include "environment.h"

namespace {
void check(addon_status status) {
    if (status != addon_ok) throw std::runtime_error("BUCK5 native bridge call failed");
}

addon_value readLaunchEnvironment(addon_env env, addon_callback_info) {
    try {
        const auto values = buck5::readLaunchEnvironment();
        addon_value result = nullptr;
        check(UxpAddonApis.uxp_addon_create_object(env, &result));
        for (const auto& [key, value] : values) {
            addon_value text = nullptr;
            check(UxpAddonApis.uxp_addon_create_string_utf8(env, value.c_str(), value.size(), &text));
            check(UxpAddonApis.uxp_addon_set_named_property(env, result, key.c_str(), text));
        }
        return result;
    } catch (const std::exception& error) {
        UxpAddonApis.uxp_addon_throw_error(env, nullptr, error.what());
    } catch (...) {
        UxpAddonApis.uxp_addon_throw_error(env, nullptr, "Could not read BUCK5 launch environment");
    }
    return nullptr;
}

addon_value init(addon_env env, addon_value exports, const addon_apis& api) {
    addon_value function = nullptr;
    if (api.uxp_addon_create_function(env, nullptr, 0, readLaunchEnvironment, nullptr, &function) != addon_ok ||
        api.uxp_addon_set_named_property(env, exports, "readLaunchEnvironment", function) != addon_ok) {
        api.uxp_addon_throw_error(env, nullptr, "Could not initialize BUCK5 native environment reader");
        return nullptr;
    }
    return exports;
}

void terminate(addon_env) {}
} // namespace

UXP_ADDON_INIT(init)
UXP_ADDON_TERMINATE(terminate)
