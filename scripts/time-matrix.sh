#!/usr/bin/env bash
# The time matrix (TS-124, decision 81): the tests at the instants and in the
# zones that have broken them, so none fails because of when it runs.
#
# usage: scripts/time-matrix.sh [--units | --browser] [--zones "<zone> ..."] [<instant> ...]
#        scripts/time-matrix.sh --matrix [<instant> ...]
#
# For each instant, the unit tests at that instant (`TEST_NOW=<instant> pnpm
# test`, test/clock.ts); then, for each instant in each zone, the browser tests
# tagged @clock with the server and the page at that instant and the browser in
# that zone (`E2E_NOW=<instant> E2E_TZ=<zone> pnpm test:e2e --grep @clock`,
# e2e/clock.ts). With no --zones, every zone below. --units or --browser runs
# that layer alone. --matrix prints the instants and zones as JSON, which the
# `time-matrix` jobs of .github/workflows/ci.yml run one cell a job.
#
# With no instants, the next of each kind after today, which
# scripts/time-matrix-instants.ts works out from the real date (TS-124b): the
# next Sunday early and late and the Monday after, the next month's end and the
# next on a Saturday, the year's end and start, and half an hour either side of
# London's next clocks going back and going forward. They are printed first. An
# instant that has passed breaks what runs on the real clock, Better Auth's
# expiries among them, so the instants are never fixed; an instant given here
# reruns a failed cell exactly while it is still to come.
#
# Each run's output is kept under time-matrix/; the last lines are one per cell,
# passed or failed, and the script fails if any cell did.
set -uo pipefail

# The pipeline's zone, and zones at, ahead of and behind it.
ZONES=(UTC Europe/London Pacific/Auckland America/Los_Angeles)

layers="units browser"
matrix=0
instants=()
while [ $# -gt 0 ]; do
	case "$1" in
	--units) layers="units" ;;
	--browser) layers="browser" ;;
	--zones)
		read -r -a ZONES <<<"${2:?--zones needs a list}"
		shift
		;;
	--matrix) matrix=1 ;;
	-*)
		echo "unknown option: $1" >&2
		exit 2
		;;
	*) instants+=("$1") ;;
	esac
	shift
done

if [ ${#instants[@]} -eq 0 ]; then
	chosen=$(node scripts/time-matrix-instants.ts) || exit 1
	# On stderr, so --matrix's JSON stays alone on stdout.
	printf 'The instants after today:\n%s\n\n' "$chosen" >&2
	read -r -d '' -a instants < <(cut -d' ' -f1 <<<"$chosen")
fi

for instant in "${instants[@]}"; do
	node -e 'if (Number.isNaN(Date.parse(process.argv[1]))) process.exit(1)' "$instant" ||
		{ echo "not an instant: $instant" >&2; exit 2; }
done

if [ "$matrix" -eq 1 ]; then
	node -e 'console.log(JSON.stringify({ instant: process.argv[1].split(" "), zone: process.argv[2].split(" ") }))' \
		"${instants[*]}" "${ZONES[*]}"
	exit 0
fi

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
# Each pass keeps its traces in a folder of its own: Playwright empties its
# output folder as it starts, so the second would delete the first's.
browser() {
	E2E_PASS=first pnpm test:e2e --grep @clock --output test-results/first
	local first=$?
	E2E_PASS=seeded pnpm test:e2e --grep @clock --output test-results/seeded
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
