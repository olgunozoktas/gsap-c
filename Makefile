CC_NATIVE  ?= gcc
CLANG      ?= clang
AR         ?= ar
PREFIX     ?= /usr/local
CFLAGS_NAT ?= -std=c11 -O3 -Wall -Wextra -Werror -Iinclude
CFLAGS_C23 ?= -std=c23 -O3 -Wall -Wextra -Werror -Iinclude
WASM_COMPILE = --target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math \
              -mbulk-memory -mnontrapping-fptoint -nostdlib -Iinclude \
              -Wall -Wextra -Werror
WASM_LINK = -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first \
              -Wl,--initial-memory=262144

CFLAGS_ASAN = -std=c11 -O1 -g -fsanitize=address,undefined,float-cast-overflow -fno-omit-frame-pointer -Wall -Wextra -Werror -Iinclude

SRCS = src/gsap_verified.c src/gsap_math.c src/gsap_ease.c src/gsap_plugins.c \
       src/gsap_morphsvg.c src/gsap_scrolltrigger.c src/gsap_extended.c src/gsap_core.c
HOST_SRCS = $(SRCS) src/gsap_host.c
PUBLIC_HDRS = include/gsap.h include/gsap_types.h include/gsap_host.h include/gsap_verified.h \
              include/gsap_math.h include/gsap_ease.h include/gsap_plugins.h \
              include/gsap_morphsvg.h include/gsap_scrolltrigger.h include/gsap_extended.h

.PHONY: all wasm simd sync-bundle native-lib test test-host test-c23 asan install docs check-supply-chain deploy-pages clean

all: wasm simd sync-bundle native-lib test test-host

# Cache LLVM bitcode per translation unit and variant. Final links retain full LTO.
WASM_SRCS := $(SRCS) src/gsap_wasm.c
SCALAR_OBJS := $(WASM_SRCS:src/%.c=dist/obj/scalar/%.o)
SIMD_OBJS := $(WASM_SRCS:src/%.c=dist/obj/simd/%.o)
-include $(SCALAR_OBJS:.o=.d) $(SIMD_OBJS:.o=.d)

$(SIMD_OBJS) dist/gsap-simd.wasm: private SIMD_FLAGS := -msimd128
$(SCALAR_OBJS): dist/obj/scalar/%.o: src/%.c Makefile
$(SIMD_OBJS): dist/obj/simd/%.o: src/%.c Makefile
$(SCALAR_OBJS) $(SIMD_OBJS):
	@mkdir -p $(@D)
	$(CLANG) $(WASM_COMPILE) $(SIMD_FLAGS) -MMD -MP -c $< -o $@

dist/gsap.wasm: $(SCALAR_OBJS)
dist/gsap-simd.wasm: $(SIMD_OBJS)
dist/gsap.wasm dist/gsap-simd.wasm:
	$(CLANG) --target=wasm32 -O3 -flto -nostdlib $(SIMD_FLAGS) $(WASM_LINK) $^ -o $@
	@chmod 0644 $@
	@ls -lh $@

dist/gsap-wasm-inline.js: dist/gsap.wasm dist/gsap-simd.wasm scripts/gen-sync-wasm.py
	python3 scripts/gen-sync-wasm.py

wasm: dist/gsap.wasm
simd: dist/gsap-simd.wasm
sync-bundle: dist/gsap-wasm-inline.js

HOST_OBJS := $(HOST_SRCS:src/%.c=dist/obj/%.o)
-include $(HOST_OBJS:.o=.d)
dist/obj/%.o: src/%.c Makefile
	@mkdir -p $(@D)
	$(CC_NATIVE) $(CFLAGS_NAT) -MMD -MP -fPIC -c $< -o $@

dist/libgsap.a: $(HOST_OBJS)
	$(AR) rcs $@ $^
	@ls -lh $@

dist/libgsap.so: $(HOST_OBJS)
	$(CC_NATIVE) -shared -Wl,-soname,libgsap.so.2 $^ -lm -o $@
	@ls -lh $@

native-lib: dist/libgsap.a dist/libgsap.so

tests/test_core: tests/test_core.c dist/libgsap.a include/*.h
	$(CC_NATIVE) $(CFLAGS_NAT) tests/test_core.c dist/libgsap.a -lm -o tests/test_core

test: tests/test_core
	./tests/test_core

examples/native_gpui_harness: dist/libgsap.a examples/native_gpui_harness.c include/gsap_host.h
	$(CC_NATIVE) $(CFLAGS_NAT) examples/native_gpui_harness.c dist/libgsap.a -lm -o examples/native_gpui_harness

test-host: examples/native_gpui_harness
	./examples/native_gpui_harness

test-c23: $(HOST_SRCS) examples/native_gpui_harness.c include/*.h
	$(CLANG) $(CFLAGS_C23) $(HOST_SRCS) examples/native_gpui_harness.c -lm -o examples/native_gpui_harness_c23
	./examples/native_gpui_harness_c23
	rm -f examples/native_gpui_harness_c23

asan: $(HOST_SRCS) tests/test_core.c examples/native_gpui_harness.c include/*.h
	$(CC_NATIVE) $(CFLAGS_ASAN) $(SRCS) tests/test_core.c -lm -o tests/test_core_asan
	./tests/test_core_asan
	rm -f tests/test_core_asan
	$(CC_NATIVE) $(CFLAGS_ASAN) $(HOST_SRCS) examples/native_gpui_harness.c -lm -o examples/native_gpui_harness_asan
	./examples/native_gpui_harness_asan
	rm -f examples/native_gpui_harness_asan

install: native-lib
	@mkdir -p "$(PREFIX)/include/gsap-c" "$(PREFIX)/lib/pkgconfig"
	cp $(PUBLIC_HDRS) "$(PREFIX)/include/gsap-c/"
	cp dist/libgsap.a "$(PREFIX)/lib/"
	cp dist/libgsap.so "$(PREFIX)/lib/libgsap.so.2.0.0"
	ln -sf libgsap.so.2.0.0 "$(PREFIX)/lib/libgsap.so.2"
	ln -sf libgsap.so.2 "$(PREFIX)/lib/libgsap.so"
	sed -e "s|@CMAKE_INSTALL_PREFIX@|$(PREFIX)|g" \
	    -e "s|@CMAKE_INSTALL_FULL_LIBDIR@|$(PREFIX)/lib|g" \
	    -e "s|@CMAKE_INSTALL_FULL_INCLUDEDIR@|$(PREFIX)/include|g" \
	    gsap-c.pc.in > "$(PREFIX)/lib/pkgconfig/gsap-c.pc"

check-supply-chain:
	@./scripts/check-supply-chain.sh

docs: wasm simd check-supply-chain
	@./scripts/build-docs.sh _site

deploy-pages: docs
	@./scripts/deploy-pages.sh

clean:
	rm -rf dist/gsap.wasm dist/gsap-simd.wasm dist/libgsap.a dist/libgsap.so dist/obj \
	       tests/test_core tests/test_core_asan examples/native_gpui_harness \
	       examples/native_gpui_harness_c23 examples/native_gpui_harness_asan bench/bench_native _site
