#include "review.h"
#include <future>
#include <sstream>
#include <iostream>

int main(int argc, char** argv) {
    const bool offline = (argc == 3 || argc == 4) && std::string(argv[2]) == "--offline";
    if (argc != 2 && !offline) return 1;
    using namespace buck5::review;
    std::atomic_bool cancelled{false};
    std::atomic_int progress{0};
    const auto root = fs::path(argv[1]) / "placement";
    if (!fs::create_directory(root)) return 11;
    fs::path temporary, destination;
    {
        const ReviewWorkspace local(fs::temp_directory_path());
        const ReviewWorkspace server(root);
        temporary = local.path;
        destination = server.path;
        const auto source = temporary / "review.mp4";
        const auto copy = destination / "review.mp4";
        std::ofstream(source, std::ios::binary) << std::string(1024 * 1024, 'a') << "tail";
        cancelled = true;
        try { copyReview(source, copy, cancelled); return 12; }
        catch (const std::runtime_error& error) {
            if (std::string(error.what()).find("cancelled") == std::string::npos) throw;
        }
        if (fs::exists(copy)) return 13;
        cancelled = false;
        copyReview(source, copy, cancelled);
        if (fs::equivalent(source, copy) || fs::file_size(copy) != 1024 * 1024 + 4) return 14;
    }
    if (fs::exists(temporary) || fs::exists(destination)) return 15;
    std::cout << "Passed: local copy, cancellation and temporary directory cleanup" << std::endl;
    const auto staging = root / ".review-test";
    if (!fs::create_directory(staging)) return 5;
    const auto partial = staging / "review.mp4";
    const auto final = root / "placed.mp4";
    std::ofstream(partial) << "verified";
    promoteReview(partial, final);
    fs::remove(partial);
    if (fs::file_size(final) != 8) return 6;
    // A different artist won the destination between validation and promotion.
    std::ofstream(partial) << "other";
    try { promoteReview(partial, final); return 7; }
    catch (const std::exception& error) {
        if (std::string(error.what()).find("already exists") == std::string::npos) throw;
    }
    if (fs::file_size(final) != 8 || fs::file_size(partial) != 5) return 8;
    const auto missing = root / "missing" / "target.mp4";
    try { promoteReview(partial, missing); return 9; }
    catch (const std::exception& error) {
        const std::string message = error.what();
        if (message.find(missing.u8string()) == std::string::npos ||
            message.find("already exists") != std::string::npos) throw;
    }
    std::cout << "Passed: review placement, competing destination and missing directory" << std::endl;
#ifndef _WIN32
    const auto bin = root / "bin";
    if (!fs::create_directory(bin)) return 16;
    for (const auto* name : {"ffmpeg", "ffprobe"}) {
        const auto tool = bin / name;
        for (int attempt = 0; attempt < 2; ++attempt) {
            if (attempt == 1) {
                std::ofstream(tool) << "non-executable fixture";
                fs::permissions(tool, fs::perms::owner_read);
            }
            try { verifyTools(bin); return 17; }
            catch (const std::runtime_error& error) {
                if (std::string(error.what()).find(tool.string()) == std::string::npos) throw;
            }
        }
        fs::permissions(tool, fs::perms::owner_exec, fs::perm_options::add);
    }
    verifyTools(bin);
    std::cout << "Passed: required encoder pair and executable permissions" << std::endl;
#endif
    {
        const ReviewWorkspace temp(root);
        FrameReader reader{temp.path/"progress.txt",progress};
        reader.update();
        std::ofstream(reader.file) << "frame=1\nother=4\nframe=2";
        reader.update();
        if (progress != 1) return 18;
        std::ofstream(reader.file,std::ios::app) << "5\r\nframe=12\nframe=990a\nframe=\n";
        reader.update();
        if (progress != 25) return 19;
        std::cout << "Passed: incremental FFmpeg frame telemetry and partial lines" << std::endl;
    }
    // Optional test binary for a synthetic clip without access to the BUCK mount.
    if (offline && argc == 4) {
        const ReviewWorkspace temp(root);
        progress = 0;
        FrameReader reader{temp.path/"progress.txt",progress};
        auto child = std::async(std::launch::async, [&] {
            run(argv[3], {"-nostdin","-v","error","-nostats","-stats_period","0.5",
                "-progress",reader.file.u8string(),"-re","-f","lavfi","-i",
                "color=s=320x180:r=24:d=3","-c:v","libx264","-tune","zerolatency","-pix_fmt","yuv420p",
                (temp.path/"review.mp4").u8string()},cancelled,&reader);
        });
        int previous = 0, samples = 0;
        while (child.wait_for(std::chrono::milliseconds(100)) != std::future_status::ready) {
            const auto frame = progress.load();
            if (frame > previous && frame < 72) {
                std::cout << "FFmpeg encoded " << frame << "/72" << std::endl;
                ++samples;
                previous = frame;
            }
        }
        child.get();
        if (samples < 2 || progress != 72) return 20;
        std::cout << "Passed: live FFmpeg progress through frame 72" << std::endl;
    }
    std::istringstream sample("[STREAM]\ncodec_type=data\n[/STREAM]\n"
                              "[STREAM]\ncodec_type=audio\nchannels=2\n[/STREAM]\n"
                              "[STREAM]\r\ncodec_type=video\r\ncodec_name=prores\r\n[/STREAM]\r\n"
                              "[STREAM]\ncodec_type=audio\nchannels=6\n[/STREAM]\n");
    auto [firstVideo, firstAudio] = readStreams(sample);
    if (firstVideo["codec_name"]!="prores" || firstAudio["channels"]!="2") return 21;
    std::istringstream silent("[STREAM]\ncodec_type=video\n[/STREAM]\n");
    try { readStreams(silent); return 22; }
    catch (const std::runtime_error& error) {
        if (std::string(error.what()) != "Missing audio stream.") throw;
    }
    if (offline && argc == 3) return 0;
    const auto toolsRoot = offline ? fs::path(argv[3]).parent_path() : tools();
    verifyTools(toolsRoot);
    for (const std::string mode : {"hq", "rgb", "alpha"}) {
        auto folder = fs::path(argv[1]) / "Production/edits/render/Creative/Edit/Task/ppro" / mode;
        if (!fs::create_directories(folder)) return 2;
        auto mov = folder / (mode + ".mov");
        const bool alpha = mode == "alpha";
        const bool hq = mode == "hq";
        run(toolsRoot/"ffmpeg", {"-v","error","-n","-f","lavfi","-i","color=c=red@0.5:s=2048x128:r=24:d=0.5,format=yuva444p10le",
            "-f","lavfi","-i","anullsrc=cl=stereo:r=48000:d=0.5","-c:v","prores_ks","-profile:v",hq?"3":"4",
            "-pix_fmt",hq?"yuv422p10le":alpha?"yuva444p10le":"yuv444p10le","-c:a","pcm_s16le",mov.string()},cancelled);
        encode(mov,2048,128,mode,12,cancelled,progress,toolsRoot);
        auto output = folder / (mode+".mp4");
        if (!fs::file_size(output)) return 3;
        for (const auto& entry : fs::directory_iterator(folder))
            if (entry.path().filename().string().find(".review-") == 0) return 10;
        try { encode(mov,2048,128,mode,12,cancelled,progress,toolsRoot); return 4; }
        catch(const std::exception& err) {
            if (std::string(err.what()).find("already exists")==std::string::npos) throw;
        }
        std::cout << "Passed: " << mode << " at 2048x128, stereo, no overwrite" << std::endl;
    }
}
