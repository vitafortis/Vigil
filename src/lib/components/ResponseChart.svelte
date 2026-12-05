<script lang="ts">
	/**
	 * Response time over a range, one series: a 2px line with a faint wash, red bands where it
	 * was down, and a crosshair that snaps to the nearest point with its value. Built as SVG
	 * that stretches to the card's width.
	 */
	export type Point = { t: number; ms: number | null; down: number; total: number };

	let { points, from, to, height = 180 }: { points: Point[]; from: number; to: number; height?: number } = $props();

	let width = $state(600);
	let hover = $state<Point | null>(null);

	const PAD = { top: 12, right: 12, bottom: 22, left: 44 };
	const plotW = $derived(Math.max(10, width - PAD.left - PAD.right));
	const plotH = $derived(height - PAD.top - PAD.bottom);

	const withMs = $derived(points.filter((p) => p.ms != null) as (Point & { ms: number })[]);
	const max = $derived.by(() => {
		const m = Math.max(10, ...withMs.map((p) => p.ms));
		// A clean top: 1, 2 or 5 × 10^n.
		const mag = 10 ** Math.floor(Math.log10(m));
		return [1, 2, 2.5, 5, 10].map((f) => f * mag).find((v) => v >= m) ?? m;
	});
	const ticks = $derived([0, max / 2, max]);

	const x = (t: number) => PAD.left + ((t - from) / Math.max(1, to - from)) * plotW;
	const y = (ms: number) => PAD.top + plotH - (ms / max) * plotH;

	/** Breaks the line where there's no reading (down, or no checks) instead of bridging the gap. */
	const segments = $derived.by(() => {
		const out: (Point & { ms: number })[][] = [];
		let cur: (Point & { ms: number })[] = [];
		// More than three usual steps apart: a gap in the checks.
		const diffs = points.slice(1).map((p, i) => p.t - points[i].t).sort((a, b) => a - b);
		const gap = diffs.length ? diffs[Math.floor(diffs.length / 2)] * 3 : 0;
		let last: number | null = null;
		for (const p of points) {
			if (p.ms == null || (last !== null && gap && p.t - last > gap)) {
				if (cur.length) out.push(cur);
				cur = [];
			}
			if (p.ms != null) cur.push(p as Point & { ms: number });
			last = p.t;
		}
		if (cur.length) out.push(cur);
		return out;
	});

	const line = (seg: { t: number; ms: number }[]) => seg.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.ms).toFixed(1)}`).join('');
	const area = (seg: { t: number; ms: number }[]) => `${line(seg)}L${x(seg.at(-1)!.t).toFixed(1)},${PAD.top + plotH}L${x(seg[0].t).toFixed(1)},${PAD.top + plotH}Z`;

	/** Down stretches, as bands across the plot: touching ones merge, so they don't stack into a solid block. */
	const bands = $derived.by(() => {
		const step = points.length > 1 ? (to - from) / points.length : 60_000;
		const w = Math.max(2, (step / Math.max(1, to - from)) * plotW);
		const out: { x: number; w: number; share: number }[] = [];
		for (const p of points.filter((p) => p.down > 0)) {
			const b = { x: x(p.t - step / 2), w, share: p.total ? p.down / p.total : 1 };
			const last = out.at(-1);
			if (last && b.x <= last.x + last.w + 1) {
				last.w = Math.max(last.w, b.x + b.w - last.x);
				last.share = Math.max(last.share, b.share);
			} else out.push(b);
		}
		return out;
	});

	const timeLabel = (t: number) => {
		const span = to - from;
		return new Date(t).toLocaleString(undefined, span > 2 * 86400_000 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
	};

	function onmove(e: PointerEvent) {
		const svg = e.currentTarget as SVGSVGElement;
		const px = e.clientX - svg.getBoundingClientRect().left;
		const t = from + ((px - PAD.left) / plotW) * (to - from);
		let best: Point | null = null;
		for (const p of points) if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
		hover = best;
	}

	const avg = $derived(withMs.length ? Math.round(withMs.reduce((a, p) => a + p.ms, 0) / withMs.length) : null);
</script>

<div class="relative" bind:clientWidth={width}>
	<svg {width} {height} class="block touch-pan-y" onpointermove={onmove} onpointerleave={() => (hover = null)} role="img" aria-label="Response time{avg != null ? `, averaging ${avg} ms` : ''}">
		{#each ticks as t (t)}
			<line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--border)" stroke-width="1" />
			<text x={PAD.left - 8} y={y(t)} dy="0.32em" text-anchor="end" class="fill-muted-foreground text-[10px] tabular-nums">{t >= 1000 ? `${(t / 1000).toFixed(t % 1000 ? 1 : 0)}s` : `${Math.round(t)}ms`}</text>
		{/each}
		{#each bands as b, i (i)}
			<rect x={b.x + 0.5} y={PAD.top + 0.5} width={Math.max(1, b.w - 1)} height={plotH - 1} rx="2" fill="color-mix(in oklch, var(--danger) {Math.round(8 + 10 * b.share)}%, transparent)" stroke="var(--danger)" stroke-opacity="0.4" />
		{/each}
		{#each segments as seg, i (i)}
			<path d={area(seg)} fill="var(--primary)" opacity="0.1" />
			<path d={line(seg)} fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
		{/each}
		<text x={PAD.left} y={height - 6} class="fill-muted-foreground text-[10px]">{timeLabel(from)}</text>
		<text x={PAD.left + plotW} y={height - 6} text-anchor="end" class="fill-muted-foreground text-[10px]">{timeLabel(to)}</text>
		{#if hover}
			<line x1={x(hover.t)} x2={x(hover.t)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--muted-foreground)" stroke-width="1" opacity="0.5" />
			{#if hover.ms != null}<circle cx={x(hover.t)} cy={y(hover.ms)} r="4" fill="var(--primary)" stroke="var(--card)" stroke-width="2" />{/if}
		{/if}
	</svg>
	{#if hover}
		{@const left = Math.min(Math.max(x(hover.t), 80), width - 80)}
		<div class="pointer-events-none absolute top-0 z-10 w-max -translate-x-1/2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[0.6875rem] shadow-surface-lg" style="left: {left}px">
			<p class="font-semibold tabular-nums">{hover.ms != null ? `${hover.ms} ms` : 'No reading'}{#if hover.down}<span class="font-normal text-danger">{` · ${hover.total > 1 ? `${hover.down} of ${hover.total} checks down` : 'down'}`}</span>{/if}</p>
			<p class="text-muted-foreground">{new Date(hover.t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
		</div>
	{/if}
	{#if !points.length}
		<p class="absolute inset-0 grid place-items-center text-xs text-muted-foreground">No checks in this range yet.</p>
	{/if}
</div>
