#pragma once
// Test build only: keeps the last moments of the app on disk, because nothing
// else survives when the system closes it.
#include <dlfcn.h>
#include <fcntl.h>
#include <link.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/sysinfo.h>
#include <ucontext.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <exception>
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
struct AbortMessage { unsigned size; char text[1]; };
inline AbortMessage** abortMessage = nullptr;
inline std::terminate_handler terminateBefore = nullptr;
inline void terminated() {
  if (auto error = std::current_exception()) {
    try {
      std::rethrow_exception(error);
    } catch (const std::exception& e) {
      line(std::string("EXCEPTION ") + std::string(e.what()).substr(0, 200));
    } catch (...) {
      line("EXCEPTION of another type");
    }
  } else line("TERMINATE without an exception");
  if (terminateBefore) terminateBefore();
  std::abort();
}
struct Code { uintptr_t at; const char* name; uintptr_t base; };
inline int inCode(dl_phdr_info* info, size_t, void* data) {
  auto* code = static_cast<Code*>(data);
  for (int i = 0; i < info->dlpi_phnum; i++) {
    const auto& part = info->dlpi_phdr[i];
    const uintptr_t start = info->dlpi_addr + part.p_vaddr;
    if (part.p_type != PT_LOAD || !(part.p_flags & PF_X) || code->at < start || code->at >= start + part.p_memsz) continue;
    code->name = info->dlpi_name;
    code->base = info->dlpi_addr;
    return 1;
  }
  return 0;
}
// Return addresses left on the stack, nearest first: close to a backtrace without unwinding.
inline void callers(uintptr_t sp) {
  char text[300];
  int used = 0, found = 0;
  const auto* word = reinterpret_cast<const uintptr_t*>(sp);
  for (int i = 0; i < 1500 && found < 18; i++) {
    Code code{word[i], nullptr, 0};
    if (!dl_iterate_phdr(inCode, &code) || !code.name) continue;
    const char* name = code.name;
    if (const char* slash = std::strrchr(name, '/')) name = slash + 1;
    if (!std::strncmp(name, "libc.", 5) || !std::strncmp(name, "ld-", 3)) continue;
    used += std::snprintf(text + used, sizeof(text) - used, " %.40s+%lx", name, static_cast<unsigned long>(code.at - code.base));
    if (++found % 3 == 0) {
      text[used++] = '\n';
      (void)!write(fd, text, used);
      used = 0;
    }
  }
  if (used) {
    text[used++] = '\n';
    (void)!write(fd, text, used);
  }
}
inline void crashed(int signal, siginfo_t* info, void* context) {
  // The system handler may hand the signal back: let the process die then.
  if (dead.exchange(true)) {
    ::signal(signal, SIG_DFL);
    raise(signal);
    return;
  }
  char text[400];
  uintptr_t at = 0, sp = 0;
#if defined(__aarch64__)
  at = static_cast<ucontext_t*>(context)->uc_mcontext.pc;
  sp = static_cast<ucontext_t*>(context)->uc_mcontext.sp;
#elif defined(__arm__)
  at = static_cast<ucontext_t*>(context)->uc_mcontext.arm_pc;
  sp = static_cast<ucontext_t*>(context)->uc_mcontext.arm_sp;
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
  if (fd >= 0) {
    char thread[17] = "";
    prctl(PR_GET_NAME, thread);
    const char* reason = abortMessage && *abortMessage ? (*abortMessage)->text : "";
    const int more = std::snprintf(text, sizeof(text), "THREAD %s %.200s\n", thread, reason);
    (void)!write(fd, text, std::min<size_t>(more, sizeof(text) - 1));
    if (sp) callers(sp);
  }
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
  abortMessage = static_cast<AbortMessage**>(dlvsym(RTLD_DEFAULT, "__abort_msg", "GLIBC_PRIVATE"));
  terminateBefore = std::set_terminate(terminated);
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
