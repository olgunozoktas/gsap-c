CC_NATIVE  ?= gcc
CLANG      ?= clang
CFLAGS_NAT ?= -std=c11 -O3 -Wall -Wextra -Werror -Iinclude
CFLAGS_WASM = --target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math \
              -mbulk-memory -mnontrapping-fptoint -nostdlib -Iinclude \
              -Wall -Wextra -Werror \
              -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first \
              -Wl,--initial-memory=262144
CFLAGS_SIMD = $(CFLAGS_WASM) -msimd128
CFLAGS_ASAN = -std=c11 -O1 -g -fsanitize=address,undefined,float-cast-overflow -fno-omit-frame-pointer -Wall -Wextra -Werror -Iinclude

SRCS = src/gsap_verified.c src/gsap_math.c src/gsap_ease.c src/gsap_plugins.c \
       src/gsap_morphsvg.c src/gsap_scrolltrigger.c src/gsap_extended.c src/gsap_core.c

.PHONY: all wasm simd test asan docs check-supply-chain deploy-pages clean

all: wasm simd test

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

wasm: dist/gsap.wasm
simd: dist/gsap-simd.wasm

tests/test_core: $(SRCS) tests/test_core.c include/*.h
	$(CC_NATIVE) $(CFLAGS_NAT) $(SRCS) tests/test_core.c -lm -o tests/test_core

test: tests/test_core
	./tests/test_core

asan: $(SRCS) tests/test_core.c include/*.h
	$(CC_NATIVE) $(CFLAGS_ASAN) $(SRCS) tests/test_core.c -lm -o tests/test_core_asan
	./tests/test_core_asan
	rm -f tests/test_core_asan

check-supply-chain:
	@./scripts/check-supply-chain.sh

docs: wasm simd check-supply-chain
	@./scripts/build-docs.sh _site

deploy-pages: docs
	@./scripts/deploy-pages.sh

clean:
	rm -rf dist/gsap.wasm dist/gsap-simd.wasm tests/test_core tests/test_core_asan bench/bench_native _site

