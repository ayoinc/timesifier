import ts from "typescript";
import { describe, expect, it } from "vitest";

// An action that cannot be undone is drawn in the error colour
// (docs/design-system.md, "A destructive confirmation uses `danger`"): the
// button that opens its confirmation is `outlined-danger`, a menu's item that
// opens it is `isDestructive`, and the button that confirms it is `danger`.
// This test reads every page and component under `app/` and fails on each
// control whose words begin with Delete, Remove, Revoke, Void or Discard and
// which is drawn as an ordinary one, naming its file and line.
//
// A control with one of those words whose action can be put back is named in
// REVERSIBLE below, with why. A new one is either drawn as the rule says or
// added there, on purpose.

/** Every file of `app/` that draws, by its path from the repository, but the gallery. */
const APP = Object.fromEntries(
	Object.entries(
		import.meta.glob<string>(["../../app/**/*.tsx", "!../../app/routes/design.tsx"], {
			eager: true,
			query: "?raw",
			import: "default",
		}),
	).map(([path, source]) => [path.replace("../../", ""), source]),
);

/** The words an action that destroys begins with. */
const DESTROYS = /^(Delete|Remove|Revoke|Void|Discard)\b/;

/** Controls that say one of those words and can be put back: `file: label`, and why. */
const REVERSIBLE: Record<string, string> = {
	"app/locks/LockSettings.tsx: Remove":
		"a setting: the lock date can be set again, and nothing is deleted",
	"app/routes/app/project.tsx: Remove from project":
		"the task stays, entries keep it, and it can be added to the project again",
	"app/routes/app/project.tsx: Remove task":
		"the confirmation of the same: the task can be added again",
	"app/routes/app/integrations.import.tsx: Discard":
		"gives up the preview of a file not yet imported; nothing kept is lost",
	"app/routes/app/invitations.import.tsx: Discard":
		"gives up the preview of a file not yet imported; nothing kept is lost",
	"app/routes/app/projects.import.tsx: Discard":
		"gives up the preview of a file not yet imported; nothing kept is lost",
	"app/timesheet/DayView.tsx: Delete entry":
		"deleted at once with Undo in the snackbar, which puts it back",
};

/** How each control says it is destructive: the attribute, and the values that say so. */
const SAYS_SO: Record<string, { attribute: string; values: readonly string[] | null }> = {
	Button: { attribute: "variant", values: ["danger", "outlined-danger"] },
	ActionForm: { attribute: "variant", values: ["danger", "outlined-danger"] },
	FormSheet: { attribute: "submitVariant", values: ["danger"] },
	MenuItem: { attribute: "isDestructive", values: null },
};

/** The words of a string, of a template with no values, or of a call given one first: `t("Remove")`. */
function wordsOf(node: ts.Node | undefined): string | null {
	if (!node) return null;
	if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
	if (ts.isTemplateExpression(node)) return node.head.text;
	if (ts.isJsxExpression(node)) return wordsOf(node.expression);
	if (ts.isCallExpression(node)) return wordsOf(node.arguments[0]);
	if (ts.isConditionalExpression(node)) return wordsOf(node.whenTrue) ?? wordsOf(node.whenFalse);
	return null;
}

/** Each destructive control in `source` drawn as an ordinary one: its line, name and words. */
function plainDestroyers(
	file: string,
	source: string,
): { line: number; control: string; label: string }[] {
	const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const found: { line: number; control: string; label: string }[] = [];
	const visit = (node: ts.Node) => {
		const opening = ts.isJsxElement(node)
			? node.openingElement
			: ts.isJsxSelfClosingElement(node)
				? node
				: null;
		const control = opening?.tagName.getText() ?? "";
		const rule = SAYS_SO[control];
		if (opening && rule) {
			const attribute = (name: string) =>
				opening.attributes.properties.find(
					(each): each is ts.JsxAttribute =>
						ts.isJsxAttribute(each) && each.name.getText() === name,
				);
			// A button's words are its children; a form's, the label of its submit button.
			const label = (
				control === "Button" || control === "MenuItem"
					? ts.isJsxElement(node)
						? node.children
								.map((child) => (ts.isJsxText(child) ? child.text : (wordsOf(child) ?? "")))
								.join("")
						: ""
					: (wordsOf(attribute("submitLabel")?.initializer) ?? "")
			).trim();
			const said = attribute(rule.attribute);
			const value = wordsOf(said?.initializer);
			const drawn =
				said !== undefined && (rule.values === null || rule.values.includes(value ?? ""));
			// The button of a sheet that gives the task up says Cancel, never one of these words.
			if (DESTROYS.test(label) && !drawn && !(`${file}: ${label}` in REVERSIBLE)) {
				found.push({
					line: tree.getLineAndCharacterOfPosition(opening.getStart()).line + 1,
					control,
					label,
				});
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(tree);
	return found;
}

describe("actions that cannot be undone (design system, destructive confirmation)", () => {
	it("every Delete, Remove, Revoke, Void and Discard under app/ is drawn in the error colour", () => {
		expect(Object.keys(APP).length).toBeGreaterThan(100);
		const offences = Object.entries(APP).flatMap(([file, source]) =>
			plainDestroyers(file, source).map(
				({ line, control, label }) =>
					`${file}:${line} <${control}> "${label}": ${
						control === "MenuItem"
							? "add isDestructive"
							: control === "FormSheet"
								? 'add submitVariant="danger"'
								: 'use variant="outlined-danger" to open a confirmation, "danger" to confirm'
					}, or name it in REVERSIBLE with why`,
			),
		);
		expect(offences).toEqual([]);
	});

	it("every control named as reversible is still there", () => {
		const gone = Object.keys(REVERSIBLE).filter((key) => {
			const [file = "", label = ""] = key.split(": ");
			return !APP[file]?.includes(label);
		});
		expect(gone).toEqual([]);
	});

	it("finds a plain Delete button, menu item and confirmation, and lets the drawn ones be", () => {
		const source = `<>
<Button variant="text" onPress={open}>Delete</Button>
<Button onPress={open}>Remove the logo</Button>
<MenuItem id="delete">Delete draft</MenuItem>
<MenuItem id="x">{t("Revoke token")}</MenuItem>
<FormSheet title="Delete?" intent="delete" submitLabel="Delete" isOpen onClose={close} />
<ActionForm intent="delete" submitLabel="Void invoice" variant="outlined" />
<Button variant="outlined-danger" onPress={open}>Delete</Button>
<Button variant="danger" slot="close">Delete</Button>
<MenuItem id="delete" isDestructive>Delete</MenuItem>
<FormSheet title="Delete?" intent="delete" submitLabel="Delete" submitVariant="danger" isOpen onClose={close} />
<ActionForm intent="delete" submitLabel="Delete estimate" variant="outlined-danger" />
<Button variant="text">Edit</Button>
<MenuItem id="archive">Archive</MenuItem>
</>`;
		expect(
			plainDestroyers("example.tsx", source).map(({ line, control }) => `${line} ${control}`),
		).toEqual(["2 Button", "3 Button", "4 MenuItem", "5 MenuItem", "6 FormSheet", "7 ActionForm"]);
	});
});
