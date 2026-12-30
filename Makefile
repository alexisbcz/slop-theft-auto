# Short names for everyday tasks. The work itself is done by ./stage; run it alone for every option.

DEMO ?= house
SIZE ?= 1600x900
TICK ?= 60
SECONDS ?= 10
# Used by profile: for example ARGS="--from 60 --save before"
ARGS ?=

BLOOD_VERSION := $(shell sed -n 's/.*toolchain: "\(.*\)".*/\1/p' workspace.blood)
export PATH := $(HOME)/.blood/bin:$(PATH)

.DEFAULT_GOAL := help
.PHONY: help setup doctor demos run web shot video build profile live test check clean

help: ## Show this list
	@awk -F ':.*## ' '/^[a-z]+:.*## / { printf "  make %-8s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo
	@echo "  Choose a demo with DEMO=name, for example: make run DEMO=stairs"

setup: ## Install the tools with Homebrew, then check them
	brew install deno naga-cli ffmpeg
	@$(MAKE) --no-print-directory doctor

doctor: ## Check that every needed tool is there
	@missing=0; \
	for tool in clang blood deno naga ffmpeg; do \
		if command -v $$tool >/dev/null; then echo "  ok       $$tool"; else echo "  missing  $$tool"; missing=1; fi; \
	done; \
	if [ $$missing = 1 ]; then echo "See \"Getting started\" in README.md."; exit 1; fi; \
	echo "  This repo uses Blood $(BLOOD_VERSION)."

demos: ## List the demos
	@ls demos

run: ## Play a demo in a window
	./stage run $(DEMO)

web: ## Play a demo in the browser
	./stage web $(DEMO)

shot: ## Draw one picture (TICK=60 SIZE=1600x900)
	./stage shot $(DEMO) --tick $(TICK) --size $(SIZE)

video: ## Record a video (SECONDS=10)
	./stage record $(DEMO) --seconds $(SECONDS)

build: ## Build one demo for Mac and web
	./stage build $(DEMO)

profile: ## Measure a demo and say what to make faster (ARGS="--save before")
	./stage profile $(DEMO) $(ARGS)

live: ## What an open window measures right now
	./stage live

test: ## Check the types and run the Blood tests
	blood check
	blood test

check: ## What your changes can affect; must pass before work goes on main
	./stage check

clean: ## Delete everything that was built, including worked-out light
	rm -rf out
