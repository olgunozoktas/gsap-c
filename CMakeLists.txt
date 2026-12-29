cmake_minimum_required(VERSION 3.16)
project(gsap_c VERSION 2.0.0 LANGUAGES C)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

option(GSAP_C_BUILD_SHARED "Build libgsap shared library" ON)
option(GSAP_C_BUILD_EXAMPLES "Build native GPUI headless harness" ON)
option(GSAP_C_ENABLE_C23 "Prefer C23 standard when supported" OFF)

if(GSAP_C_ENABLE_C23)
    set(GSAP_C_STD_FEATURE c_std_23)
else()
    set(GSAP_C_STD_FEATURE c_std_11)
endif()

set(GSAP_C_SOURCES
    src/gsap_verified.c
    src/gsap_math.c
    src/gsap_ease.c
    src/gsap_plugins.c
    src/gsap_morphsvg.c
    src/gsap_scrolltrigger.c
    src/gsap_extended.c
    src/gsap_core.c
    src/gsap_host.c
)

set(GSAP_C_PUBLIC_HEADERS
    include/gsap.h
    include/gsap_types.h
    include/gsap_host.h
    include/gsap_verified.h
    include/gsap_math.h
    include/gsap_ease.h
    include/gsap_plugins.h
    include/gsap_morphsvg.h
    include/gsap_scrolltrigger.h
    include/gsap_extended.h
)

add_library(gsap_static STATIC ${GSAP_C_SOURCES})
add_library(gsap::gsap ALIAS gsap_static)
set_target_properties(gsap_static PROPERTIES OUTPUT_NAME gsap EXPORT_NAME gsap)
target_compile_features(gsap_static PUBLIC ${GSAP_C_STD_FEATURE})
target_include_directories(gsap_static
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:include/gsap-c>
)
find_library(MATH_LIBRARY m)
if(MATH_LIBRARY)
    target_link_libraries(gsap_static PUBLIC ${MATH_LIBRARY})
endif()

if(GSAP_C_BUILD_SHARED)
    add_library(gsap_shared SHARED ${GSAP_C_SOURCES})
    add_library(gsap::gsap_shared ALIAS gsap_shared)
    set_target_properties(gsap_shared PROPERTIES OUTPUT_NAME gsap VERSION ${PROJECT_VERSION} SOVERSION 2)
    target_compile_features(gsap_shared PUBLIC ${GSAP_C_STD_FEATURE})
    target_include_directories(gsap_shared
        PUBLIC
            $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
            $<INSTALL_INTERFACE:include/gsap-c>
    )
    if(MATH_LIBRARY)
        target_link_libraries(gsap_shared PUBLIC ${MATH_LIBRARY})
    endif()
endif()

if(GSAP_C_BUILD_EXAMPLES)
    add_executable(native_gpui_harness examples/native_gpui_harness.c)
    target_link_libraries(native_gpui_harness PRIVATE gsap::gsap)
endif()

include(GNUInstallDirs)
include(CMakePackageConfigHelpers)

install(TARGETS gsap_static EXPORT gsap_cTargets
    ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR}
    LIBRARY DESTINATION ${CMAKE_INSTALL_LIBDIR}
)
if(GSAP_C_BUILD_SHARED)
    install(TARGETS gsap_shared EXPORT gsap_cTargets
        ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR}
        LIBRARY DESTINATION ${CMAKE_INSTALL_LIBDIR}
    )
endif()
install(FILES ${GSAP_C_PUBLIC_HEADERS} DESTINATION ${CMAKE_INSTALL_INCLUDEDIR}/gsap-c)

set(GSAP_C_CMAKE_INSTALL_DIR "${CMAKE_INSTALL_LIBDIR}/cmake/gsap_c")
install(EXPORT gsap_cTargets
    FILE gsap_cTargets.cmake
    NAMESPACE gsap::
    DESTINATION "${GSAP_C_CMAKE_INSTALL_DIR}"
)

configure_package_config_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/gsap_cConfig.cmake.in"
    "${CMAKE_CURRENT_BINARY_DIR}/gsap_cConfig.cmake"
    INSTALL_DESTINATION "${GSAP_C_CMAKE_INSTALL_DIR}"
)
write_basic_package_version_file(
    "${CMAKE_CURRENT_BINARY_DIR}/gsap_cConfigVersion.cmake"
    VERSION ${PROJECT_VERSION}
    COMPATIBILITY SameMajorVersion
)
install(FILES
    "${CMAKE_CURRENT_BINARY_DIR}/gsap_cConfig.cmake"
    "${CMAKE_CURRENT_BINARY_DIR}/gsap_cConfigVersion.cmake"
    DESTINATION "${GSAP_C_CMAKE_INSTALL_DIR}"
)

configure_file(gsap-c.pc.in ${CMAKE_CURRENT_BINARY_DIR}/gsap-c.pc @ONLY)
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/gsap-c.pc DESTINATION ${CMAKE_INSTALL_LIBDIR}/pkgconfig)
