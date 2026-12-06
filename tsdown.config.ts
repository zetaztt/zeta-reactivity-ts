import { defineConfig } from "tsdown";

export default defineConfig({
	entry: ["src/index.ts"],
	format: "esm",
	platform: "neutral",
	target: "es2022",
	tsconfig: "tsconfig.src.json",
	dts: {
		typecheck: true,
		tsc: { eager: true },
	},
});
