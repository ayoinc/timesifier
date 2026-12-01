import { cloudflare } from "@cloudflare/vite-plugin";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tailwindcss(), reactRouter()],
	resolve: {
		tsconfigPaths: true,
	},
	// `vite preview` serves the production build to the browser tests. By default it
	// puts its own CORS middleware in front of the Worker, which adds `Vary: Origin`
	// to every response; production's Workers Static Assets add none. With it, WebKit
	// fetched both fonts app/root.tsx preloads a second time after the page had
	// loaded and drew the page in the stand-in faces until they came: a page
	// measured at `load` was then laid out in other faces than in production, and
	// on Linux a pixel shorter (e2e/landing.spec.ts, "script takes the page over").
	preview: { cors: false },
});
