/**
 * `rows` grouped once by `key`, each group in the rows' order. A read that
 * works out something for each of many people looks up their group instead
 * of scanning every row for each person, so it grows with the rows, not with
 * people × rows (TS-098f, decision 90).
 */
export function groupBy<T, K>(rows: Iterable<T>, key: (row: T) => K): Map<K, T[]> {
	const groups = new Map<K, T[]>();
	for (const row of rows) {
		const at = key(row);
		const group = groups.get(at);
		if (group) group.push(row);
		else groups.set(at, [row]);
	}
	return groups;
}
