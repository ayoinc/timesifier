import { randomUUID } from "node:crypto";

// The organisation the table audit photographs (SHOT_SET=filled in
// zz-component-shots.spec.ts): clients, projects, tasks, people, three weeks of
// time, expenses, leave in each state, invoices and estimates in each state,
// weeks waiting for approval and a long activity log. Written as SQL for
// `wrangler d1 execute`, as the other seeding specs do; nothing here is a test.

/** The three weeks that hold the time: Monday 30 November to Sunday 20 December 2026. */
export const FILLED_FROM = "2026-11-30";
export const FILLED_TO = "2026-12-20";
/** The last of them, whose weeks wait for approval. */
export const FILLED_WEEK = "2026-12-14";

const LONG_CLIENT =
	"The Very Long Named Company of Northern European Timetable Printers and Binders";
const LONG_PROJECT =
	"Timetable redesign and print production for the winter season of 2026 to 2027";

const text = (value: string | null) => (value === null ? "null" : `'${value.replace(/'/g, "''")}'`);
const addDays = (day: string, days: number) =>
	new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export interface FilledSeed {
	/** The statements, in an order that satisfies every foreign key. */
	statements: string[];
	/** An invoice with lines and a payment, whose own page is photographed. */
	invoice: string;
	/** An estimate with lines. */
	estimate: string;
	/** A draft invoice with one line. */
	draft: string;
	/** A project with a person on its team. */
	project: string;
	/** A recurring invoice with a line. */
	recurring: string;
}

/**
 * @param org SQL that selects the organisation's id.
 * @param owner SQL that selects the signed-in owner's id.
 */
export function filledSeed(org: string, owner: string): FilledSeed {
	const out: string[] = [];
	const now = Date.parse("2026-12-21T09:00:00Z");
	const row = (table: string, values: Record<string, string | number | null>) => {
		const columns = Object.keys(values);
		out.push(
			`insert into ${table} (${columns.join(", ")}) values (${columns
				.map((column) => {
					const value = values[column];
					return value === null ? "null" : String(value);
				})
				.join(", ")});`,
		);
	};
	const stamped = { organisation_id: org, created_at: now, updated_at: now };

	out.push(`update organisations set currency = 'GBP' where id = ${org};`);

	const people = [
		["Grace Hopper", "admin"],
		["Katherine Johnson", "member"],
		["Alan Turing", "member"],
		["Margaret Hamilton", "member"],
		["Wolfeschlegelsteinhausenbergerdorff-Featherstonehaugh, Maximilian", "member"],
		["Tim Berners-Lee", "member"],
		// A second owner, so that the first may leave.
		["Hedy Lamarr", "owner"],
	].map(([name, role]) => ({ id: randomUUID(), name: name ?? "", role: role ?? "member" }));
	for (const person of people) {
		row("users", {
			id: text(person.id),
			name: text(person.name),
			email: text(`filled-${person.id}@example.com`),
			email_verified: 1,
			created_at: now,
			updated_at: now,
		});
		row("memberships", {
			id: text(randomUUID()),
			...stamped,
			user_id: text(person.id),
			role: text(person.role),
		});
	}
	const everyone = [owner, ...people.map((person) => text(person.id))];
	const team = randomUUID();
	row("teams", { id: text(team), ...stamped, name: text("Studio"), name_key: text("studio") });
	everyone.forEach((user, index) => {
		row("team_members", {
			id: text(randomUUID()),
			...stamped,
			team_id: text(team),
			user_id: user,
			is_manager: index === 0 ? 1 : 0,
		});
	});

	const clients = [
		"Harbour and Vale",
		"Kestrel Rail",
		LONG_CLIENT,
		"Åsgård & Søn A/S",
		"Bright Line Buses",
		"City Transport Authority",
		"Dovetail Ferries",
		"Eastern Light Railway",
		"Fen Country Coaches",
		"Greenway Trams",
		"Highland Sleeper",
		"Inner Circle Metro",
		"Junction Works",
		"Old Client Ltd",
	].map((name, index) => ({ id: randomUUID(), name, archived: index === 13 }));
	clients.forEach((client, index) => {
		row("clients", {
			id: text(client.id),
			...stamped,
			name: text(client.name),
			name_key: text(client.name.toLowerCase()),
			code: text(`C${String(index + 1).padStart(3, "0")}`),
			code_key: text(`c${String(index + 1).padStart(3, "0")}`),
			archived_at: client.archived ? now : null,
		});
	});
	const client = (index: number) => clients[index % clients.length]?.id ?? "";

	const projects = [
		"Website rebuild",
		LONG_PROJECT,
		"Internal",
		"Brand guidelines",
		"Signage audit",
		"Platform clocks",
		"Annual report",
		"Wayfinding",
		"Ticket hall",
		"Passenger research",
		"Monthly retainer",
		"Support",
		"Fare tables",
		"Route maps",
		"Station posters",
		"Accessibility review",
		"Rolling stock livery",
		"Depot signage",
		"App icons",
		"Onboard screens",
		"Press pack",
		"Photography",
		"Tender response",
		"Old campaign",
	].map((name, index) => ({ id: randomUUID(), name, archived: index === 23 }));
	projects.forEach((project, index) => {
		row("projects", {
			id: text(project.id),
			...stamped,
			name: text(project.name),
			name_key: text(project.name.toLowerCase()),
			client_id: index === 2 ? null : text(client(index)),
			code: text(`P-${String(index + 1).padStart(3, "0")}`),
			code_key: text(`p-${String(index + 1).padStart(3, "0")}`),
			budget_kind: text(index < 6 && index !== 2 ? "hours" : "none"),
			budget_amount:
				index < 6 && index !== 2 ? ([1200, 6000, 0, 600, 900, 2400][index] ?? null) : null,
			archived_at: project.archived ? now : null,
		});
	});
	const project = (index: number) => projects[index % 12]?.id ?? "";

	const tasks = [
		"Design",
		"Development",
		"Project management",
		"Research",
		"Copywriting",
		"Proofreading and checking against the operators' own sheets before print",
		"Meetings",
		"Travel",
		"Administration",
		"Old task",
	].map((name, index) => ({ id: randomUUID(), name, index }));
	for (const task of tasks) {
		row("tasks", {
			id: text(task.id),
			...stamped,
			name: text(task.name),
			name_key: text(task.name.toLowerCase()),
			billable_by_default: task.index < 6 ? 1 : 0,
			common: task.index % 3 === 0 ? 1 : 0,
			archived_at: task.index === 9 ? now : null,
		});
	}
	for (let p = 0; p < 12; p++) {
		for (let t = 0; t < 4; t++) {
			row("project_tasks", {
				id: text(randomUUID()),
				...stamped,
				project_id: text(project(p)),
				task_id: text(tasks[(p + t) % 9]?.id ?? ""),
				billable: p === 2 ? 0 : 1,
			});
		}
	}

	row("rates", {
		id: text(randomUUID()),
		...stamped,
		kind: text("billable"),
		amount_minor: 9500,
		currency: text("GBP"),
		effective_from: text("2026-01-01"),
	});
	row("rates", {
		id: text(randomUUID()),
		...stamped,
		kind: text("cost"),
		amount_minor: 4200,
		currency: text("GBP"),
		effective_from: text("2026-01-01"),
	});

	// Three weeks of time: each person, each weekday, two or three entries.
	everyone.forEach((user, who) => {
		for (let day = 0; day < 21; day++) {
			if (day % 7 > 4) continue;
			const on = addDays(FILLED_FROM, day);
			const blocks = [
				[9, 0, 150 + ((who * 7 + day * 13) % 5) * 15],
				[13, 0, 120 + ((who * 11 + day * 5) % 7) * 15],
				...(day % 3 === who % 3 ? [[16, 30, 45 + (who % 3) * 15]] : []),
			];
			blocks.forEach(([hour = 9, minute = 0, minutes = 60], block) => {
				const from = Date.parse(
					`${on}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`,
				);
				const p = (who + day + block * 3) % 12;
				row("time_entries", {
					id: text(randomUUID()),
					...stamped,
					user_id: user,
					project_id: text(project(p)),
					task_id: text(tasks[(p + block) % 9]?.id ?? ""),
					description: text(
						block === 2
							? "A long note about checking every column of the winter timetable against the operator sheets before it goes to print"
							: (["Design review", "Build", "Proofs", "Planning", "Site visit"][(who + day) % 5] ??
									""),
					),
					started_at: from,
					ended_at: from + minutes * 60_000,
					spent_on: text(on),
					billable: p === 2 ? 0 : 1,
				});
			});
		}
	});

	// Weeks: the first approved, the second approved or returned, the third waiting.
	everyone.forEach((user, who) => {
		[0, 7, 14].forEach((offset, week) => {
			if (who === 0 && week === 2) return;
			const status =
				week === 0 ? "approved" : week === 1 ? (who === 3 ? "returned" : "approved") : "submitted";
			if (week === 2 && who === 6) return;
			row("periods", {
				id: text(randomUUID()),
				...stamped,
				user_id: user,
				starts_on: text(addDays(FILLED_FROM, offset)),
				ends_on: text(addDays(FILLED_FROM, offset + 6)),
				status: text(status),
				submitted_at: now - (3 - week) * 7 * 86_400_000,
				decided_by: status === "submitted" ? null : owner,
				decided_at: status === "submitted" ? null : now - 86_400_000,
				comment:
					status === "returned"
						? text(
								"Thursday is logged to Platform clocks but the site visit was for Signage audit. Please move it and submit again.",
							)
						: null,
			});
		});
	});

	const categories = [
		["Travel", null, null],
		["Mileage", "mile", 45],
		["Subsistence", null, null],
		["Software and subscriptions", null, null],
	].map(([name, unit, price]) => ({ id: randomUUID(), name: String(name), unit, price }));
	for (const category of categories) {
		row("expense_categories", {
			id: text(category.id),
			...stamped,
			name: text(`${category.name} (audit)`),
			name_key: text(`${category.name.toLowerCase()} (audit)`),
			unit_name: category.unit === null ? null : text(String(category.unit)),
			unit_price_minor: category.price === null ? null : Number(category.price),
		});
	}
	const amounts = [
		1250, 123_456_789, 4599, 18_000, 99, 250_000, 7340, 1_999_999, 12_050, 600, 45_000, 2_375,
		86_420, 310, 15_075, 9_900,
	];
	amounts.forEach((amount, index) => {
		const mileage = index % 4 === 1 && index > 1;
		const receipt = index % 3 !== 2;
		row("expenses", {
			id: text(randomUUID()),
			...stamped,
			// Ten are the owner's, in the week the audit opens; the rest are other people's.
			user_id: index < 10 ? owner : (everyone[index % everyone.length] ?? owner),
			project_id: text(project(index)),
			category_id: text(categories[mileage ? 1 : index % 4 === 1 ? 0 : index % 4]?.id ?? ""),
			spent_on: text(addDays(FILLED_WEEK, index % 5)),
			amount_minor: mileage ? 45 * (20 + index * 10) : amount,
			currency: text(index === 6 ? "EUR" : "GBP"),
			quantity_milli: mileage ? (20 + index * 10) * 1000 : null,
			unit_price_minor: mileage ? 45 : null,
			billable: index % 2,
			reimbursable: index % 5 === 0 ? 0 : 1,
			notes:
				index % 4 === 0
					? text(
							"Return train to the printers for the press pass, with the taxi from the station because the proofs would not fit on the bus",
						)
					: index % 4 === 3
						? null
						: text("Client workshop"),
			receipt_key: receipt ? text(`audit/${randomUUID()}`) : null,
			receipt_name: receipt
				? text(
						index === 0
							? "a-very-long-receipt-file-name-from-the-ticket-office-2026-11-30.pdf"
							: "receipt.pdf",
					)
				: null,
			receipt_type: receipt ? text("application/pdf") : null,
			accepted_at: index % 3 === 0 ? now : null,
			accepted_by: index % 3 === 0 ? owner : null,
		});
	});

	const kind = (key: string) =>
		`(select id from leave_kinds where organisation_id = ${org} and key = '${key}')`;
	const leave = [
		[0, "annual", "2027-01-11", "2027-01-15", "pending", "Skiing"],
		[0, "annual", "2026-12-28", "2026-12-31", "approved", null],
		[0, "sick", "2026-11-12", "2026-11-12", "approved", null],
		[0, "annual", "2026-10-05", "2026-10-06", "refused", null],
		[0, "annual", "2026-09-14", "2026-09-18", "withdrawn", null],
		[0, "annual", "2026-08-03", "2026-08-07", "cancelled", null],
		[1, "annual", "2027-01-04", "2027-01-08", "pending", null],
		[
			2,
			"annual",
			"2027-02-15",
			"2027-02-26",
			"pending",
			"A fortnight for my sister's wedding in Trondheim; Alan has agreed to cover the Kestrel proofs while I am away",
		],
		[3, "sick", "2026-12-21", "2026-12-22", "pending", null],
		[5, "annual", "2027-03-01", "2027-03-01", "pending", "Half a day"],
		[4, "annual", "2026-12-23", "2026-12-24", "approved", null],
		[6, "annual", "2026-12-07", "2026-12-08", "approved", null],
		[7, "annual", "2026-11-23", "2026-11-24", "refused", null],
	] as const;
	leave.forEach(([who, key, from, to, status, note], index) => {
		const decided = status === "approved" || status === "refused";
		row("leave_requests", {
			id: text(randomUUID()),
			...stamped,
			user_id: everyone[who] ?? owner,
			kind_id: kind(key),
			starts_on: text(from),
			ends_on: text(to),
			starts_half: index === 9 ? 1 : 0,
			ends_half: 0,
			status: text(status),
			note: text(note),
			decided_by: decided ? owner : null,
			decided_at: decided ? now : null,
			comment:
				status === "refused"
					? text("Two of the studio are already away that week and the tender is due.")
					: null,
		});
	});

	const tax = randomUUID();
	row("taxes", { id: text(tax), ...stamped, name: text("VAT"), rate_basis_points: 2000 });
	const lines = [
		["time", "Design: 42.5 hours", 42_500, 9500],
		["time", `${LONG_PROJECT}: proofreading and checking`, 118_250, 9500],
		["expense", "Return train to the printers", 1000, 18_640],
		["fixed", "Brand guidelines, second stage", 1000, 1_250_000],
		["manual", "Licence for the typeface, one year", 3000, 49_900],
	] as const;
	const subtotal = lines.reduce((sum, [, , q, price]) => sum + Math.round((q * price) / 1000), 0);
	const invoices = [
		["INV-0001", 0, "paid", "2026-09-01", 30, 480_000],
		["INV-0002", 1, "paid", "2026-09-15", 30, 1_275_050],
		["INV-0003", 2, "sent", "2026-10-01", 30, 123_456_789],
		["INV-0004", 3, "partially_paid", "2026-10-20", 30, 0],
		["INV-0005", 4, "sent", "2026-12-10", 30, 86_400],
		["INV-0006", 5, "void", "2026-11-02", 14, 250_000],
		["INV-0007", 2, "draft", "2026-12-18", 30, 9_999_999],
		["INV-0008", 0, "draft", "2026-12-21", 30, 7200],
		["INV-0009", 6, "sent", "2026-11-05", 14, 345_600],
		["INV-0010", 7, "partially_paid", "2026-11-20", 30, 1_800_000],
	] as const;
	const ids = invoices.map(() => randomUUID());
	const shown = ids[3] ?? "";
	// The database keeps an issued invoice's lines as they are, and takes a
	// payment only on an invoice that is owed: so the one with lines starts as
	// a draft, the ones that are paid start as sent, and each gets its state last.
	const paid = [0, 1, 3, 9];
	invoices.forEach(([number, who, final, issued, terms, total], index) => {
		const status = index === 3 ? "draft" : paid.includes(index) ? "sent" : final;
		const own = index === 3;
		const sub = own ? subtotal : total;
		const taxed = own ? Math.round(sub * 0.2) : 0;
		row("invoices", {
			id: text(ids[index] ?? ""),
			...stamped,
			number: text(number),
			client_id: text(client(who)),
			status: text(status),
			currency: text(index === 8 ? "EUR" : "GBP"),
			issued_on: text(issued),
			due_on: text(addDays(issued, terms)),
			po_number: own ? text("PO-2026-004417") : null,
			subject: text(own ? `${LONG_PROJECT}, October` : "Work in the month"),
			notes: own ? text("Payment within 30 days to the account on our letterhead.") : null,
			subtotal_minor: sub,
			tax_minor: taxed,
			total_minor: sub + taxed,
			sent_at: final === "draft" ? null : now,
			voided_at: final === "void" ? now : null,
		});
	});
	lines.forEach(([lineKind, description, quantity, price], position) => {
		row("invoice_lines", {
			id: text(randomUUID()),
			...stamped,
			invoice_id: text(shown),
			position,
			kind: text(lineKind),
			description: text(description),
			project_id: lineKind === "manual" ? null : text(project(1)),
			quantity_milli: quantity,
			unit_price_minor: price,
			amount_minor: Math.round((quantity * price) / 1000),
			tax_id: text(tax),
		});
	});
	out.push(`update invoices set status = 'sent' where id = ${text(shown)};`);
	const draft = ids[6] ?? "";
	row("invoice_lines", {
		id: text(randomUUID()),
		...stamped,
		invoice_id: text(draft),
		position: 0,
		kind: text("manual"),
		description: text("Licence for the typeface, one year"),
		project_id: null,
		quantity_milli: 1000,
		unit_price_minor: 9_999_999,
		amount_minor: 9_999_999,
		tax_id: null,
	});
	const payment = (invoice: number, amount: number, on: string, method: string) =>
		row("payments", {
			id: text(randomUUID()),
			organisation_id: org,
			invoice_id: text(ids[invoice] ?? ""),
			kind: text("payment"),
			amount_minor: amount,
			paid_on: text(on),
			method: text(method),
			note: null,
			recorded_by: owner,
			created_at: now,
		});
	payment(0, 480_000, "2026-09-20", "bank_transfer");
	payment(1, 1_000_000, "2026-10-01", "bank_transfer");
	payment(1, 275_050, "2026-10-10", "card");
	payment(3, 500_000, "2026-11-10", "bank_transfer");
	payment(9, 600_000, "2026-12-01", "cheque");
	for (const index of paid) {
		out.push(
			`update invoices set status = ${text(invoices[index]?.[2] ?? "sent")} where id = ${text(ids[index] ?? "")};`,
		);
	}

	const estimates = [
		["EST-0001", 0, "accepted", "2026-08-20", 480_000],
		["EST-0002", 2, "sent", "2026-12-01", 123_456_789],
		["EST-0003", 3, "declined", "2026-10-11", 64_000],
		["EST-0004", 4, "draft", "2026-12-19", 1_250_000],
		["EST-0005", 8, "sent", "2026-12-15", 99_950],
		["EST-0006", 9, "draft", "2026-12-20", 12_000],
	] as const;
	const estimateIds = estimates.map(() => randomUUID());
	estimates.forEach(([number, who, status, issued, total], index) => {
		const own = index === 1;
		row("estimates", {
			id: text(estimateIds[index] ?? ""),
			...stamped,
			number: text(number),
			client_id: text(client(who)),
			status: text(status),
			currency: text("GBP"),
			issued_on: text(issued),
			subject: text(own ? LONG_PROJECT : "Proposal"),
			subtotal_minor: own ? subtotal : total,
			total_minor: own ? subtotal : total,
			sent_at: status === "draft" ? null : now,
			decided_at: status === "accepted" || status === "declined" ? now : null,
		});
	});
	lines.forEach(([, description, quantity, price], position) => {
		row("estimate_lines", {
			id: text(randomUUID()),
			...stamped,
			estimate_id: text(estimateIds[1] ?? ""),
			position,
			description: text(description),
			quantity_milli: quantity,
			unit_price_minor: price,
			amount_minor: Math.round((quantity * price) / 1000),
		});
	});

	const recurring = randomUUID();
	[
		[0, "monthly", "2027-01-01"],
		[2, "quarterly", "2027-01-01"],
		[4, "yearly", "2027-04-01"],
	].forEach(([who, frequency, next], index) => {
		row("recurring_invoices", {
			id: text(index === 0 ? recurring : randomUUID()),
			...stamped,
			client_id: text(client(Number(who))),
			frequency: text(String(frequency)),
			starts_on: text("2026-01-01"),
			next_issue_on: text(String(next)),
			currency: text("GBP"),
			subject: text("Monthly retainer"),
		});
	});
	row("recurring_invoice_lines", {
		id: text(randomUUID()),
		...stamped,
		recurring_invoice_id: text(recurring),
		position: 0,
		description: text("Monthly retainer, twenty hours"),
		quantity_milli: 20_000,
		unit_price_minor: 9500,
	});
	[
		[0, 250_000],
		[2, 123_456_789],
		[5, 0],
	].forEach(([who = 0, balance = 0]) => {
		row("retainers", {
			id: text(randomUUID()),
			...stamped,
			client_id: text(client(who)),
			currency: text("GBP"),
			balance_minor: balance,
		});
	});

	// More than one page of the activity log, which lists 200 to a page.
	const actions = [
		["time_entry.created", "time_entry"],
		["time_entry.updated", "time_entry"],
		["time_entry.deleted", "time_entry"],
		["time_entry.started", "time_entry"],
		["time_entry.stopped", "time_entry"],
		["period.submitted", "period"],
		["period.approved", "period"],
		["period.returned", "period"],
	] as const;
	for (let index = 0; index < 260; index++) {
		const [action, subject] = actions[index % actions.length] ?? actions[0];
		const actor = everyone[index % everyone.length] ?? owner;
		row("activity_records", {
			id: text(randomUUID()),
			organisation_id: org,
			actor_id: index % 37 === 0 ? null : actor,
			source: text(index % 37 === 0 ? "system" : index % 11 === 0 ? "api" : "web"),
			action: text(action),
			subject_type: text(subject),
			subject_id: text(randomUUID()),
			owner_id: actor,
			summary: text("{}"),
			created_at: now - index * 47 * 60_000,
		});
	}

	// One of each thing whose removal cannot be undone, for the destructive set.
	row("saved_reports", {
		id: text(randomUUID()),
		...stamped,
		owner_id: owner,
		name: text("Kestrel Rail, this month"),
		query: text(`view=time&range=custom&from=${FILLED_FROM}&to=${FILLED_TO}&group=project`),
		shared: 0,
	});
	row("api_tokens", {
		id: text(randomUUID()),
		organisation_id: org,
		name: text("Payroll export"),
		token_hash: text(randomUUID()),
		prefix: text("tsf_audt"),
		scopes: text('["time:read"]'),
		created_by: owner,
		created_at: now,
	});
	row("webhooks", {
		id: text(randomUUID()),
		...stamped,
		url: text("https://hooks.example.com/timesifier"),
		events: text('["time_entry.created"]'),
		secret_hash: text(randomUUID()),
		created_by: owner,
	});
	row("calendar_feeds", {
		id: text(randomUUID()),
		organisation_id: org,
		user_id: owner,
		kind: text("person"),
		token_hash: text(randomUUID()),
		created_at: now,
	});
	row("organisation_domains", {
		id: text(randomUUID()),
		organisation_id: org,
		domain: text(`northline-${randomUUID().slice(0, 8)}.example`),
		token: text(randomUUID()),
		verified_at: now,
		created_at: now,
	});
	row("public_holidays", {
		id: text(randomUUID()),
		...stamped,
		day: text("2027-01-01"),
		name: text("New Year's Day"),
	});
	row("project_members", {
		id: text(randomUUID()),
		...stamped,
		project_id: text(project(0)),
		user_id: everyone[1] ?? owner,
		role: text("member"),
		starts_on: text(FILLED_FROM),
		source_kind: text("manual"),
		created_by: owner,
	});

	return {
		statements: out,
		invoice: shown,
		estimate: estimateIds[1] ?? "",
		draft,
		project: project(0),
		recurring,
	};
}
