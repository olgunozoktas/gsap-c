CC_NATIVE  ?= gcc
CLANG      ?= clang
AR         ?= ar
PREFIX     ?= /usr/local
CFLAGS_NAT ?= -std=c11 -O3 -Wall -Wextra -Werror -Iinclude
CFLAGS_C23 ?= -std=c23 -O3 -Wall -Wextra -Werror -Iinclude
CFLAGS_WASM = --target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math \
              -mbulk-memory -mnontrapping-fptoint -nostdlib -Iinclude \
              -Wall -Wextra -Werror \
              -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first \
              -Wl,--initial-memory=262144
CFLAGS_SIMD = $(CFLAGS_WASM) -msimd128
CFLAGS_ASAN = -std=c11 -O1 -g -fsanitize=address,undefined,float-cast-overflow -fno-omit-frame-pointer -Wall -Wextra -Werror -Iinclude

SRCS = src/gsap_verified.c src/gsap_math.c src/gsap_ease.c src/gsap_plugins.c \
       src/gsap_morphsvg.c src/gsap_scrolltrigger.c src/gsap_extended.c src/gsap_core.c
HOST_SRCS = $(SRCS) src/gsap_host.c
PUBLIC_HDRS = include/gsap.h include/gsap_types.h include/gsap_host.h include/gsap_verified.h \
              include/gsap_math.h include/gsap_ease.h include/gsap_plugins.h \
              include/gsap_morphsvg.h include/gsap_scrolltrigger.h include/gsap_extended.h

.PHONY: all wasm simd sync-bundle native-lib test test-host test-c23 asan install docs check-supply-chain deploy-pages clean

all: wasm simd sync-bundle native-lib test test-host

dist/gsap.wasm: $(SRCS) src/gsap_wasm.c include/*.h
	@mkdir -p dist
	$(CLANG) $(CFLAGS_WASM) $(SRCS) src/gsap_wasm.c -o dist/gsap.wasm
	@chmod 0644 dist/gsap.wasm
	@ls -lh dist/gsap.wasm

dist/gsap-simd.wasm: $(SRCS) src/gsap_wasm.c include/*.h
	@mkdir -p dist
	$(CLANG) $(CFLAGS_SIMD) $(SRCS) src/gsap_wasm.c -o dist/gsap-simd.wasm
	@chmod 0644 dist/gsap-simd.wasm
	@ls -lh dist/gsap-simd.wasm

dist/gsap-wasm-inline.js: dist/gsap.wasm dist/gsap-simd.wasm scripts/gen-sync-wasm.py
	python3 scripts/gen-sync-wasm.py

wasm: dist/gsap.wasm
simd: dist/gsap-simd.wasm
sync-bundle: dist/gsap-wasm-inline.js

dist/libgsap.a: $(HOST_SRCS) include/*.h
	@mkdir -p dist/obj
	@for f in $(HOST_SRCS); do \
	  obj="dist/obj/$$(basename $$f .c).o"; \
	  $(CC_NATIVE) $(CFLAGS_NAT) -fPIC -c $$f -o $$obj || exit 1; \
	done
	$(AR) rcs dist/libgsap.a dist/obj/*.o
	@ls -lh dist/libgsap.a

dist/libgsap.so: dist/libgsap.a
	$(CC_NATIVE) -shared -Wl,-soname,libgsap.so.2 dist/obj/*.o -lm -o dist/libgsap.so
	@ls -lh dist/libgsap.so

native-lib: dist/libgsap.a dist/libgsap.so

tests/test_core: $(SRCS) tests/test_core.c include/*.h
	$(CC_NATIVE) $(CFLAGS_NAT) $(SRCS) tests/test_core.c -lm -o tests/test_core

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
