#pragma once
// Test build only: keeps the last moments of the app on disk, because nothing
// else survives when the system closes it.
#include <dlfcn.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/sysinfo.h>
#include <ucontext.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>

namespace testbox {
constexpr auto kNow = "/data/nuvio-box";
constexpr auto kBefore = "/data/nuvio-box-prev";
inline int fd = -1;
inline std::atomic<long long> beat{0};
inline std::atomic<bool> away{false};
inline struct sigaction before[NSIG];

inline long long ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::steady_clock::now().time_since_epoch()).count();
}
inline void line(const std::string& text) {
  if (fd < 0) return;
  const auto full = std::to_string(ms() / 1000 % 10000) + " " + text + "\n";
  (void)!write(fd, full.data(), full.size());
}
inline int rss() {
  int pages = 0, total = 0;
  if (auto* file = std::fopen("/proc/self/statm", "r")) {
    if (std::fscanf(file, "%d %d", &total, &pages) != 2) pages = 0;
    std::fclose(file);
  }
  return static_cast<int>(static_cast<long long>(pages) * sysconf(_SC_PAGESIZE) / 1048576);
}
inline std::atomic<bool> dead{false};
inline void crashed(int signal, siginfo_t* info, void* context) {
  // The system handler may hand the signal back: let the process die then.
  if (dead.exchange(true)) {
    ::signal(signal, SIG_DFL);
    raise(signal);
    return;
  }
  char text[400];
  uintptr_t at = 0;
#if defined(__aarch64__)
  at = static_cast<ucontext_t*>(context)->uc_mcontext.pc;
#elif defined(__arm__)
  at = static_cast<ucontext_t*>(context)->uc_mcontext.arm_pc;
#endif
  Dl_info where{};
  dladdr(reinterpret_cast<void*>(at), &where);
  const char* name = where.dli_fname ? where.dli_fname : "?";
  if (const char* slash = std::strrchr(name, '/')) name = slash + 1;
  const int size = std::snprintf(
      text, sizeof(text), "CRASH signal=%d code=%d in %s +0x%lx %.120s\n", signal, info->si_code,
      name, static_cast<unsigned long>(at - reinterpret_cast<uintptr_t>(where.dli_fbase)),
      where.dli_sname ? where.dli_sname : "");
  if (fd >= 0 && size > 0) (void)!write(fd, text, std::min<size_t>(size, sizeof(text) - 1));
  sigaction(signal, &before[signal], nullptr);
  raise(signal);
}
// The system puts its own handler in place after the app starts.
inline void watch() {
  for (int signal : {SIGSEGV, SIGABRT, SIGBUS, SIGILL, SIGFPE, SIGTERM}) {
    struct sigaction now{};
    sigaction(signal, nullptr, &now);
    if ((now.sa_flags & SA_SIGINFO) && now.sa_sigaction == crashed) continue;
    struct sigaction action{};
    action.sa_sigaction = crashed;
    action.sa_flags = SA_SIGINFO | SA_ONSTACK;
    sigaction(signal, &action, &before[signal]);
  }
}
inline void start() {
  if (fd >= 0) return;
  std::rename(kNow, kBefore);
  fd = open(kNow, O_CREAT | O_TRUNC | O_WRONLY | O_APPEND | O_CLOEXEC, 0600);
  watch();
  beat = ms();
  std::thread([] {
    int lastRss = 0;
    long long lastLine = 0;
    for (;;) {
      std::this_thread::sleep_for(std::chrono::milliseconds(500));
      if (!dead) watch();
      if (away) continue;
      const auto now = ms();
      const auto silent = now - beat;
      const int size = rss();
      if (silent < 1500 && std::abs(size - lastRss) < 25 && now - lastLine < 10000) continue;
      struct sysinfo system{};
      sysinfo(&system);
      const auto mb = [&](unsigned long v) { return std::to_string(static_cast<unsigned long long>(v) * system.mem_unit / 1048576); };
      line("mem app=" + std::to_string(size) + " free=" + mb(system.freeram) + "/" + mb(system.totalram) +
           (silent < 1500 ? "" : " JS BLOCKED " + std::to_string(silent) + "ms"));
      lastRss = size;
      lastLine = now;
    }
  }).detach();
}
inline std::string previous() {
  std::string text;
  if (auto* file = std::fopen(kBefore, "r")) {
    std::fseek(file, 0, SEEK_END);
    const long size = std::ftell(file);
    std::fseek(file, std::max(0L, size - 2600), SEEK_SET);
    text.resize(2600);
    text.resize(std::fread(text.data(), 1, text.size(), file));
    std::fclose(file);
  }
  return text;
}
}  // namespace testbox
