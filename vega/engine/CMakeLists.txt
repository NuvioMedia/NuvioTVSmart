cmake_minimum_required(VERSION 3.19)
project(NuvioEngine VERSION 1.0 LANGUAGES CXX C)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
add_link_options("LINKER:--no-undefined" "LINKER:-z,defs")

# Static libraries from scripts/prepare-vega-engine.sh and prepare-vega-local.sh
set(NATIVE "${CMAKE_CURRENT_SOURCE_DIR}/native/${CMAKE_SYSTEM_PROCESSOR}")

find_package(turbomoduleAPI CONFIG REQUIRED)
find_package(Kepler REQUIRED)
kepler_add_idl_import_library(video-viewport-idl PACKAGES
  com.amazon.kepler.uitoolkit.react
  com.amazon.kepler.uitoolkit.view
  com.amazon.kepler.graphics
)
kepler_add_turbo_module_library(NuvioEngine SHARED
  kepler/turbo-modules/generated/NuvioEngineSpec.h
  kepler/turbo-modules/NuvioEngine.h
  kepler/turbo-modules/generated/NuvioEngineSpec.cpp
  kepler/turbo-modules/NuvioEngine.cpp
  kepler/AutoLinkInit.cpp
)
target_include_directories(NuvioEngine PRIVATE "${NATIVE}/include" "${NATIVE}/audio/include")
target_link_libraries(NuvioEngine PRIVATE
  video-viewport-idl
  "${NATIVE}/audio/lib/libavcodec.a"
  "${NATIVE}/audio/lib/libswresample.a"
  "${NATIVE}/audio/lib/libavutil.a"
  m
  "${NATIVE}/lib/libnuvio_engine.a"
  "${NATIVE}/lib/libtorrent-rasterbar.a"
  "${NATIVE}/lib/libssl.a"
  "${NATIVE}/lib/libcrypto.a"
  pthread
  dl
)
install(TARGETS NuvioEngine)
install(FILES "${NATIVE}/local/libnuvio_local.so" DESTINATION lib)
