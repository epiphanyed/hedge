import { ComputeEngine } from './vendor/compute-engine.mjs';

let engine = null;

function ce() {
	if (!engine) engine = new ComputeEngine();
	return engine;
}

function hasError(expr) {
	if (!expr || typeof expr !== 'object') return false;
	if (Array.isArray(expr)) {
		if (expr[0] === 'Error' || expr[0] === 'ErrorCode') return true;
		return expr.some(hasError);
	}
	return false;
}

/** 按需调用。canonical: false，避免库改写原始结构。失败返回 null。 */
export function parseLatexJson(latex) {
	const raw = String(latex || '')
		.trim()
		.replace(/^\$\$|^\\\[|^\\\(|^\$/, '')
		.replace(/\$\$?$|\\\]$|\\\)$/, '')
		.trim();
	if (!raw) return null;
	try {
		const parsed = ce().parse(raw, { canonical: false });
		const json = parsed && parsed.json;
		if (json == null || hasError(json)) return null;
		return json;
	} catch (err) {
		console.warn('compute-engine parse failed', err && err.message ? err.message : err);
		return null;
	}
}
