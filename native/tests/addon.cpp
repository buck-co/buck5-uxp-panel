// Exercise the compiled library through the SDK ABI, without requiring Premiere.
#include "UxpAddonShared.h"
#include <dlfcn.h>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct addon_value__ {
    std::string text;
    std::map<std::string, addon_value> properties;
    addon_callback callback = nullptr;
};
struct addon_env__ {
    std::vector<std::unique_ptr<addon_value__>> values;
    std::string error;
    bool rejectObjects = false;
    addon_value allocate() {
        values.push_back(std::make_unique<addon_value__>());
        return values.back().get();
    }
};

int main(int argc, char** argv) {
    if (argc != 3) return 1;
    const auto library = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!library) { std::cerr << dlerror() << '\n'; return 2; }
    const auto init = reinterpret_cast<uxp_addon_initialize_func>(dlsym(library, "uxp_addon_init"));
    const auto terminate = reinterpret_cast<void (*)(addon_env)>(dlsym(library, "uxp_addon_terminate"));
    if (!init || !terminate) return 3;
    addon_apis api{};
    api.uxp_addon_create_object = [](addon_env env, addon_value* result) {
        if (env->rejectObjects) return addon_generic_failure;
        *result = env->allocate(); return addon_ok;
    };
    api.uxp_addon_create_string_utf8 = [](addon_env env, const char* text, size_t length, addon_value* result) {
        *result = env->allocate(); (*result)->text.assign(text, length); return addon_ok;
    };
    api.uxp_addon_create_function = [](addon_env env, const char*, size_t, addon_callback callback, void*, addon_value* result) {
        *result = env->allocate(); (*result)->callback = callback; return addon_ok;
    };
    api.uxp_addon_set_named_property = [](addon_env, addon_value object, const char* name, addon_value value) {
        object->properties[name] = value; return addon_ok;
    };
    api.uxp_addon_throw_error = [](addon_env env, const char*, const char* message) {
        env->error = message; return addon_ok;
    };
    addon_env__ env;
    auto exports = env.allocate();
    if (init(&env, exports, std::move(api)) != exports || !env.error.empty()) return 4;
    if (exports->properties.size() != 3 || !exports->properties.count("reviewJob") || !exports->properties.count("readLaunchEnvironment")) return 5;
    if (!exports->properties.count("reviewProtocol") ||
        exports->properties.at("reviewProtocol")->text != "buck-ffmpeg-8.1.2-v5") return 9;
    const std::string scenario = argv[2];
    env.rejectObjects = scenario == "api-failure";
    auto result = exports->properties.at("readLaunchEnvironment")->callback(&env, nullptr);
    if (scenario == "api-failure" || scenario == "oversize") {
        if (result || env.error.empty()) return 6;
    } else {
        if (!result || !env.error.empty()) return 7;
        std::map<std::string, std::string> actual;
        for (const auto& [key, value] : result->properties) actual[key] = value->text;
        const std::map<std::string, std::string> expected = scenario == "empty"
            ? std::map<std::string, std::string>{}
            : std::map<std::string, std::string>{
                {"BUCK5_DAEMON_HOST", "http://localhost:49356"},
                {"BUCK5_BRIDGE_URL", "ws://localhost:49341"},
                {"BUCK_SOFTWARE_ID", "493374941"},
                {"BUCK_PROJECT", "POST_SANDBOX"},
                {"BUCK_PROJECT_ID", "493268704"},
            {"BUCK5_PROJECT_ID", "493268704"},
            };
        if (actual != expected) return 8;
    }
    terminate(&env);
    dlclose(library);
    std::cout << "Compiled add-on ABI passed: " << scenario << '\n';
    return 0;
}
