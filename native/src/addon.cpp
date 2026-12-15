#include "UxpAddon.h"
#include "UxpAddonShared.h"
#include "environment.h"
#include "review.h"
#include <future>
#include <mutex>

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

// One bounded background job. Polling keeps Adobe objects on the UXP thread.
struct ReviewJob {
    std::atomic_bool cancelled{false};
    std::atomic_int progress{buck5::review::checkingMaster};
    std::future<void> future;
    std::string id;
    ~ReviewJob() { cancelled = true; if (future.valid()) future.wait(); }
};
std::map<addon_env,std::unique_ptr<ReviewJob>> jobs;
std::mutex jobLock;

addon_value reviewJob(addon_env env, addon_callback_info info) {
    try {
        size_t count = 7;
        addon_value argv[7]{};
        check(UxpAddonApis.uxp_addon_get_cb_info(env, info, &count, argv, nullptr, nullptr));
        const auto text = [&](size_t index) {
            char data[8192];
            size_t length = 0;
            if (index >= count) throw std::runtime_error("Missing review parameter.");
            check(UxpAddonApis.uxp_addon_get_value_string_utf8(env,argv[index],data,sizeof(data),&length));
            if (!length || length>=sizeof(data)-1 || std::string(data,length).find('\0')!=std::string::npos)
                throw std::runtime_error("Invalid review parameter.");
            return std::string(data,length);
        };
        const auto action=text(0);
        int done=1;
        {
            std::lock_guard<std::mutex> lock(jobLock);
            auto& job=jobs[env];
            if (action=="check") {
                buck5::review::tools();
            } else if (action=="start") {
                if (job && job->future.valid()) throw std::runtime_error("A review is still running.");
                const auto path=std::filesystem::u8path(text(2));
                const auto width=std::stoi(text(3)), height=std::stoi(text(4)), frames=std::stoi(text(6));
                const auto master=text(5);
                job=std::make_unique<ReviewJob>();
                job->id=text(1);
                job->future=std::async(std::launch::async,[=,state=job.get()]{
                    buck5::review::encode(path,width,height,master,frames,state->cancelled,state->progress);
                });
                done=0;
            } else {
                if (!job || !job->future.valid() || job->id!=text(1))
                    throw std::runtime_error("Review job no longer exists.");
                if (action=="cancel") job->cancelled=true;
                else if (action!="poll") throw std::runtime_error("Unknown review operation.");
                if (job->future.wait_for(std::chrono::seconds(0))==std::future_status::ready) {
                    job->future.get();
                    done=buck5::review::reviewDone;
                } else done=job->progress.load();
            }
        }
        addon_value result=nullptr;
        check(UxpAddonApis.uxp_addon_create_int32(env,done,&result));
        return result;
    } catch (const std::exception& error) {
        UxpAddonApis.uxp_addon_throw_error(env,nullptr,error.what());
    } catch (...) { UxpAddonApis.uxp_addon_throw_error(env,nullptr,"Review operation failed."); }
    return nullptr;
}


addon_value init(addon_env env, addon_value exports, const addon_apis& api) {
    constexpr char protocol[] = "buck-ffmpeg-8.1.2-v5";
    addon_value marker = nullptr;
    if (api.uxp_addon_create_string_utf8(env, protocol, sizeof(protocol) - 1, &marker) != addon_ok ||
        api.uxp_addon_set_named_property(env, exports, "reviewProtocol", marker) != addon_ok) {
        api.uxp_addon_throw_error(env, nullptr, "Could not identify the BUCK5 review encoder.");
        return nullptr;
    }
    addon_value function = nullptr;
    if (api.uxp_addon_create_function(env, nullptr, 0, readLaunchEnvironment, nullptr, &function) != addon_ok ||
        api.uxp_addon_set_named_property(env, exports, "readLaunchEnvironment", function) != addon_ok ||
        api.uxp_addon_create_function(env, nullptr, 0, reviewJob, nullptr, &function) != addon_ok ||
        api.uxp_addon_set_named_property(env, exports, "reviewJob", function) != addon_ok) {
        api.uxp_addon_throw_error(env, nullptr, "Could not initialize BUCK5 native environment reader");
        return nullptr;
    }
    return exports;
}

void terminate(addon_env env) { std::lock_guard<std::mutex> lock(jobLock); jobs.erase(env); }
} // namespace

UXP_ADDON_INIT(init)
UXP_ADDON_TERMINATE(terminate)
