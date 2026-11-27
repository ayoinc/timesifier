#!/usr/bin/env bash
# The time matrix (TS-124, decision 81): the tests at the instants and in the
# zones that have broken them, so none fails because of when it runs.
#
# usage: scripts/time-matrix.sh [--units | --browser] [--zones "<zone> ..."] [<instant> ...]
#        scripts/time-matrix.sh --matrix
#
# For each instant, the unit tests at that instant (`TEST_NOW=<instant> pnpm
# test`, test/clock.ts); then, for each instant in each zone, the browser tests
# tagged @clock with the server and the page at that instant and the browser in
# that zone (`E2E_NOW=<instant> E2E_TZ=<zone> pnpm test:e2e --grep @clock`,
# e2e/clock.ts). With no instants, every one below; with no --zones, every zone
# below. --units or --browser runs that layer alone. --matrix prints the
# instants and zones as JSON, which the nightly `time-matrix` job of
# .github/workflows/ci.yml runs one cell a job.
#
# Each run's output is kept under time-matrix/; the last lines are one per cell,
# passed or failed, and the script fails if any cell did.
set -uo pipefail

# Instants in UTC. 2026-11-11 is a Wednesday, as the tests state.
INSTANTS=(
	2026-11-22T00:30:00Z # Sunday, early: typed time has no room before now (W08)
	2026-11-22T23:30:00Z # Sunday, late
	2026-11-23T00:30:00Z # Monday, early
	2026-10-31T23:30:00Z # Saturday, the month's end
	2026-11-30T23:30:00Z # Monday, the month's end
	2026-12-31T23:30:00Z # Thursday, the year's end
	2027-01-01T00:30:00Z # Friday, the year's start
	2026-10-25T00:30:00Z # Sunday: London's clocks go back at 01:00 UTC
	2026-10-25T01:30:00Z
	2026-03-29T00:30:00Z # Sunday: London's clocks go forward at 01:00 UTC
	2026-03-29T01:30:00Z
)
# The pipeline's zone, and zones at, ahead of and behind it.
ZONES=(UTC Europe/London Pacific/Auckland America/Los_Angeles)

layers="units browser"
instants=()
while [ $# -gt 0 ]; do
	case "$1" in
	--units) layers="units" ;;
	--browser) layers="browser" ;;
	--zones)
		read -r -a ZONES <<<"${2:?--zones needs a list}"
		shift
		;;
	--matrix)
		node -e 'console.log(JSON.stringify({ instant: process.argv[1].split(" "), zone: process.argv[2].split(" ") }))' \
			"${INSTANTS[*]}" "${ZONES[*]}"
		exit 0
		;;
	-*)
		echo "unknown option: $1" >&2
		exit 2
		;;
	*) instants+=("$1") ;;
	esac
	shift
done
[ ${#instants[@]} -eq 0 ] && instants=("${INSTANTS[@]}")

for instant in "${instants[@]}"; do
	node -e 'if (Number.isNaN(Date.parse(process.argv[1]))) process.exit(1)' "$instant" ||
		{ echo "not an instant: $instant" >&2; exit 2; }
done

mkdir -p time-matrix
results=()
failed=0

# One cell: its name, then the command, run with its output kept in a file.
cell() {
	local name="$1"
	shift
	local log="time-matrix/${name//[:\/]/-}.log"
	echo "== $name"
	if "$@" >"$log" 2>&1; then
		results+=("passed  $name")
	else
		results+=("FAILED  $name (see $log)")
		failed=1
		tail -n 40 "$log"
	fi
}

# The @clock browser tests at one instant in one zone, in the pipeline's two
# passes (playwright.config.ts, E2E_PASS): in one pass the tests that seed the
# database bring in every other Chromium test, which --grep does not narrow.
# The second runs even when the first failed, and serves the build it left.
browser() {
	E2E_PASS=first pnpm test:e2e --grep @clock
	local first=$?
	E2E_PASS=seeded pnpm test:e2e --grep @clock
	local seeded=$?
	[ "$first" -eq 0 ] && [ "$seeded" -eq 0 ]
}

for instant in "${instants[@]}"; do
	if [[ " $layers " == *" units "* ]]; then
		cell "units $instant" env TEST_NOW="$instant" pnpm test
	fi
	if [[ " $layers " == *" browser "* ]]; then
		for zone in "${ZONES[@]}"; do
			E2E_NOW="$instant" E2E_TZ="$zone" cell "browser $instant $zone" browser
		done
	fi
done

echo
printf '%s\n' "${results[@]}"
exit "$failed"
