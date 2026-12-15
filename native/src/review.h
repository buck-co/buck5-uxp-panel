#pragma once

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <charconv>
#include <filesystem>
#include <fstream>
#include <map>
#include <random>
#include <string>
#include <system_error>
#include <thread>
#include <vector>
#ifdef _WIN32
#include <windows.h>
#else
#include <spawn.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <signal.h>
#include <unistd.h>
#include <crt_externs.h>
#endif

namespace buck5::review {
namespace fs = std::filesystem;

inline void verifyTools(const fs::path& root) {
#ifdef _WIN32
    const char* names[] = {"ffmpeg.exe", "ffprobe.exe"};
#else
    const char* names[] = {"ffmpeg", "ffprobe"};
#endif
    for (const auto* name : names) {
        const auto path = root / name;
        std::error_code error;
        bool available = fs::is_regular_file(path, error);
#ifndef _WIN32
        available = available && access(path.c_str(), X_OK) == 0;
#endif
        if (!available)
            throw std::runtime_error("Missing or inaccessible review tool: " + path.u8string() +
                                     ". Check the BUCK mount and execute permissions.");
    }
}

// Never accept executable paths or CLI arguments from a document or a bridge peer.
inline fs::path tools() {
#ifdef _WIN32
    const fs::path root{L"C:\\Program Files\\FFmpeg\\bin"};
#else
    const fs::path root{"/System/Volumes/Data/buck/globalprefs/PIPELINE/Repository/ffmpeg/8.1.2/platform-osx/bin"};
#endif
    verifyTools(root);
    return root;
}

// Native poll protocol. Nonnegative values are actual FFmpeg output frames.
constexpr int checkingMaster = -1, checkingReview = -2, copyingReview = -3, reviewDone = -4;

struct FrameReader {
    fs::path file;
    std::atomic_int& frames;
    std::streamoff offset = 0;
    void update() noexcept {
        // The child can be halfway through a line. Consume only complete lines
        // and never interrupt a running encoder if telemetry is unavailable.
        try {
            std::ifstream stream(file, std::ios::binary);
            stream.seekg(offset);
            std::string line;
            while (std::getline(stream, line) && !stream.eof()) {
                offset = stream.tellg();
                if (line.compare(0, 6, "frame=") != 0) continue;
                if (!line.empty() && line.back() == '\r') line.pop_back();
                const auto start = line.find_first_not_of(' ', 6);
                if (start == std::string::npos) continue;
                int value = 0;
                const char* end = line.data() + line.size();
                const auto parsed = std::from_chars(line.data()+start, end, value);
                if (parsed.ec == std::errc{} && parsed.ptr == end && value > frames.load())
                    frames = value;
            }
        } catch (...) { /* Telemetry is optional. */ }
    }
};

inline void run(fs::path executable, std::vector<std::string> args, const std::atomic_bool& cancelled,
                FrameReader* progress = nullptr) {
    if (cancelled) throw std::runtime_error("Review cancelled.");
    const auto timeout = executable.filename() == "ffprobe"
        ? std::chrono::seconds(90) : std::chrono::hours(4);
    const auto deadline = std::chrono::steady_clock::now() + timeout;
#ifdef _WIN32
    executable += L".exe";
    std::wstring command = L"\"" + executable.wstring() + L"\"";
    for (const auto& arg : args) {
        if (arg.find('"') != std::string::npos) throw std::runtime_error("Invalid path.");
        command += L" \"" + fs::u8path(arg).wstring() + L"\"";
    }
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION info{};
    if (!CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, FALSE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &startup, &info))
        throw std::runtime_error("Could not start the review encoder.");
    CloseHandle(info.hThread);
    while (WaitForSingleObject(info.hProcess, 100) == WAIT_TIMEOUT) {
        if (progress) progress->update();
        if (cancelled || std::chrono::steady_clock::now() >= deadline) {
            TerminateProcess(info.hProcess, 1);
            WaitForSingleObject(info.hProcess, INFINITE);
            break;
        }
    }
    DWORD code = 1;
    GetExitCodeProcess(info.hProcess, &code);
    CloseHandle(info.hProcess);
    const bool ok = code == 0;
#else
    args.insert(args.begin(), executable.string());
    std::vector<char*> argv;
    for (auto& arg : args) argv.push_back(arg.data());
    argv.push_back(nullptr);
    pid_t pid;
    const int spawnError = posix_spawn(&pid, executable.c_str(), nullptr, nullptr, argv.data(), *_NSGetEnviron());
    if (spawnError != 0)
        throw std::system_error(spawnError, std::generic_category(), "Could not start " + executable.u8string());
    int status = 0;
    for (;;) {
        const auto result = waitpid(pid, &status, WNOHANG);
        if (result == pid) break;
        if (result < 0 && errno != EINTR) throw std::runtime_error("Lost review process.");
        if (progress) progress->update();
        if (cancelled || std::chrono::steady_clock::now() >= deadline) kill(pid, SIGKILL);
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    const bool ok = WIFEXITED(status) && WEXITSTATUS(status) == 0;
#endif
    if (progress) progress->update();
    if (!ok && !cancelled && std::chrono::steady_clock::now() >= deadline)
        throw std::runtime_error(executable.filename().string() + " timed out after " +
                                 std::to_string(timeout.count()) + " seconds. Check storage access and retry.");
    if (!ok || cancelled) throw std::runtime_error("Review cancelled or " + executable.filename().string() + " failed.");
}

using Properties = std::map<std::string, std::string>;
struct Streams { Properties video, audio; };

// Match FFmpeg's 0:v:0 and 0:a:0 mappings, ignoring timecode and extra tracks.
inline Streams readStreams(std::istream& input) {
    Streams streams;
    Properties fields;
    for (std::string line; std::getline(input,line);) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "[STREAM]") { fields.clear(); continue; }
        if (line == "[/STREAM]") {
            if (fields["codec_type"] == "video" && streams.video.empty()) streams.video = fields;
            if (fields["codec_type"] == "audio" && streams.audio.empty()) streams.audio = fields;
            continue;
        }
        const auto split = line.find('=');
        if (split != std::string::npos) fields[line.substr(0,split)] = line.substr(split+1);
    }
    if (streams.video.empty()) throw std::runtime_error("Missing video stream.");
    if (streams.audio.empty()) throw std::runtime_error("Missing audio stream.");
    return streams;
}

inline Streams probe(const fs::path& root, const fs::path& media, const fs::path& output,
                     const std::atomic_bool& cancelled) {
    run(root / "ffprobe", {"-v","error","-protocol_whitelist","file",
        "-show_entries","stream=codec_type,codec_name,width,height,pix_fmt,profile,avg_frame_rate,nb_frames,channels",
        "-of","default","-o",output.u8string(),media.u8string()}, cancelled);
    std::ifstream input(output);
    return readStreams(input);
}

inline std::runtime_error reviewExists(const fs::path& final) {
    return std::runtime_error("Review already exists at " + final.u8string() +
                              ". Inspect the version before retrying.");
}

inline void promoteReview(const fs::path& partial, const fs::path& final) {
#ifdef _WIN32
    if (MoveFileW(partial.c_str(), final.c_str())) return;
    const auto code = GetLastError();
    if (code == ERROR_FILE_EXISTS || code == ERROR_ALREADY_EXISTS) throw reviewExists(final);
    const std::error_code error(static_cast<int>(code), std::system_category());
    const std::string operation = "MoveFileW";
#else
    // NFS may support hard links but not Darwin's exclusive rename. A link
    // exposes the complete file atomically. Cleanup removes only the staging name.
    if (::link(partial.c_str(), final.c_str()) == 0) return;
    const std::error_code linkError(errno, std::generic_category());
    if (linkError.value() == EEXIST) throw reviewExists(final);
    // Some volumes support exclusive rename but cannot create hard links.
    if (renamex_np(partial.c_str(), final.c_str(), RENAME_EXCL) == 0) return;
    const std::error_code error(errno, std::generic_category());
    if (error.value() == EEXIST) throw reviewExists(final);
    const std::string operation = "Hard link failed (" + linkError.message() + ", " +
        std::to_string(linkError.value()) + "). Exclusive rename";
#endif
    throw std::runtime_error("Could not place the verified MP4 at " + final.u8string() +
        ". " + operation + " failed (" + error.message() + ", " + std::to_string(error.value()) + ").");
}

// Own only directories created by this job. Never remove an existing version.
struct ReviewWorkspace {
    const fs::path path;
    explicit ReviewWorkspace(const fs::path& parent)
        : path(parent / (".review-" + std::to_string(std::random_device{}()))) {
#ifdef _WIN32
        if (!fs::create_directory(path)) throw std::runtime_error("Could not reserve review workspace.");
#else
        if (::mkdir(path.c_str(), 0700) != 0)
            throw fs::filesystem_error("Could not reserve review workspace", path,
                                       std::error_code(errno, std::generic_category()));
#endif
    }
    ReviewWorkspace(const ReviewWorkspace&) = delete;
    ReviewWorkspace& operator=(const ReviewWorkspace&) = delete;
    ~ReviewWorkspace() {
        std::error_code error;
        for (const auto* file : {"master.txt","progress.txt","review.txt","review.mp4"})
            fs::remove(path/file,error);
        fs::remove(path,error);
    }
};

inline void copyReview(const fs::path& local, const fs::path& staged, const std::atomic_bool& cancelled) {
    if (cancelled) throw std::runtime_error("Review cancelled.");
    if (!fs::copy_file(local, staged))
        throw std::runtime_error("Could not copy the review to " + staged.u8string());
    const auto bytes = fs::file_size(local);
    if (!bytes || fs::file_size(staged) != bytes)
        throw std::runtime_error("Incomplete review copy at " + staged.u8string());
    std::ifstream source(local, std::ios::binary), copy(staged, std::ios::binary);
    std::vector<char> a(1024 * 1024), b(a.size());
    for (auto remaining = bytes; remaining;) {
        if (cancelled) throw std::runtime_error("Review cancelled.");
        const auto count = std::min<uintmax_t>(a.size(), remaining);
        if (!source.read(a.data(), count) || !copy.read(b.data(), count) ||
            !std::equal(a.begin(), a.begin() + count, b.begin()))
            throw std::runtime_error("Review copy verification failed at " + staged.u8string());
        remaining -= count;
    }
}

inline void encode(const fs::path& mov, int width, int height, const std::string& master,
                   int frames, const std::atomic_bool& cancelled, std::atomic_int& progress,
                   const fs::path& root = tools()) {
    progress = checkingMaster;
    const auto source = mov.generic_u8string();
    if (!mov.is_absolute() || mov.extension() != ".mov" || mov.lexically_normal() != mov ||
        source.find("/Production/edits/render/") == std::string::npos ||
        mov.parent_path().filename() != mov.stem() || !fs::is_regular_file(mov) || fs::is_symlink(mov))
        throw std::runtime_error("Expected an existing BUCK editorial master.");
    auto final = mov;
    final.replace_extension(".mp4");
    if (fs::exists(final)) throw reviewExists(final);
    const ReviewWorkspace local(fs::temp_directory_path());
    const auto& work = local.path;
    const auto partial = work / "review.mp4";
    const auto initialSize = fs::file_size(mov);
    const auto initialTime = fs::last_write_time(mov);
    auto [video, audio] = probe(root,mov,work/"master.txt",cancelled);
    if (video["codec_name"]!="prores" || video["profile"]!=(master=="hq"?"HQ":"4444") ||
        (master=="alpha" && video["pix_fmt"].find("yuva")!=0) ||
        video["width"]!=std::to_string(width) || video["height"]!=std::to_string(height) ||
        video["nb_frames"]!=std::to_string(frames) || audio["channels"]!="2")
        throw std::runtime_error("Check the ProRes profile, alpha, source dimensions, frame count and stereo audio.");
    FrameReader reader{work/"progress.txt", progress};
    progress = 0;
    run(root/"ffmpeg",{"-nostdin","-v","error","-xerror","-n","-stats_period","0.5",
        "-progress",reader.file.u8string(),"-protocol_whitelist","file",
        "-i",mov.u8string(),"-map","0:v:0","-map","0:a:0","-c:v","libx264","-profile:v","high",
        "-pix_fmt","yuv420p","-b:v","8000k","-maxrate","8000k","-bufsize","16000k","-g","10",
        "-keyint_min","10","-sc_threshold","0","-movflags","+faststart","-c:a","aac","-b:a","128k",
        "-nostats",partial.u8string()},cancelled,&reader);
    progress = checkingReview;
    auto [review, aac] = probe(root,partial,work/"review.txt",cancelled);
    if (review["codec_name"]!="h264" || review["profile"]!="High" || review["pix_fmt"]!="yuv420p" ||
        aac["codec_name"]!="aac" || aac["channels"]!="2" ||
        review["nb_frames"]!=video["nb_frames"] || review["avg_frame_rate"]!=video["avg_frame_rate"] ||
        review["width"]!=video["width"] || review["height"]!=video["height"] ||
        initialSize!=fs::file_size(mov) || initialTime!=fs::last_write_time(mov) || cancelled)
        throw std::runtime_error("Review verification failed or the master changed.");

    // Copy across volumes first. Only the last, atomic placement is on the share.
    progress = copyingReview;
    const ReviewWorkspace server(mov.parent_path());
    const auto staged = server.path / "review.mp4";
    copyReview(partial, staged, cancelled);
    if (initialSize != fs::file_size(mov) || initialTime != fs::last_write_time(mov) || cancelled)
        throw std::runtime_error("Review cancelled or the master changed during the copy.");
    promoteReview(staged, final);
}
} // namespace buck5::review
