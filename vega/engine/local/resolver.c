// Go refers to the DNS record lookup of libresolv, which these services never
// use: host names go through getaddrinfo.
__attribute__((visibility("hidden"))) int res_search(const char *name, int class, int type, unsigned char *answer, int length) {
  return -1;
}
