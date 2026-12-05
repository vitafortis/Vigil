<script lang="ts">
	import type { Beat } from '#lib/types.ts';
	import { dateTime } from '#lib/client/format.ts';

	/**
	 * The last checks, oldest on the left. Height is a second signal besides color (red and green
	 * look alike to many): down is full height, failing and partial a little less, up and maintenance shorter,
	 * an empty slot a stub.
	 */
	let { beats, slots = 40, class: cls = '' }: { beats: Beat[]; slots?: number; class?: string } = $props();
	const padded = $derived([...Array(Math.max(0, slots - beats.length)).fill(null), ...beats.slice(-slots)] as (Beat | null)[]);
	const look = {
		0: 'h-full tick-down',
		1: 'h-[70%] tick-up',
		2: 'h-[85%] tick-pending',
		3: 'h-[70%] tick-maintenance',
		4: 'h-[85%] tick-partial'
	} as const;
	const word = { 0: 'Down', 1: 'Up', 2: 'Failing', 3: 'Maintenance', 4: 'Partial' } as const;
	let hover = $state<{ b: Beat; x: number } | null>(null);
	let box = $state<HTMLDivElement>();
</script>

<div class="relative {cls}" bind:this={box} onpointerleave={() => (hover = null)} role="img" aria-label="Recent checks: {beats.filter((b) => b.s === 0).length} down of {beats.length}">
	<div class="flex h-6 items-end gap-[2px]">
		{#each padded as b, i (i)}
			{#if b}
				<span
					role="img"
					aria-label={word[b.s]}
					class="tick min-w-[3px] flex-1 {look[b.s]} {hover?.b === b ? 'opacity-70' : ''}"
					onpointerenter={(e) => (hover = { b, x: (e.currentTarget as HTMLElement).offsetLeft + (e.currentTarget as HTMLElement).offsetWidth / 2 })}
				></span>
			{:else}
				<span class="tick tick-none h-[25%] min-w-[3px] flex-1"></span>
			{/if}
		{/each}
	</div>
	{#if hover}
		{@const left = Math.min(Math.max(hover.x, 70), (box?.offsetWidth ?? 200) - 70)}
		<div class="pointer-events-none absolute bottom-full z-20 mb-1.5 w-max max-w-56 -translate-x-1/2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[0.6875rem] shadow-surface-lg" style="left: {left}px">
			<p class="font-medium">{word[hover.b.s]}{#if hover.b.ms != null}<span class="font-normal text-muted-foreground">{` · ${hover.b.ms} ms`}</span>{/if}</p>
			<p class="text-muted-foreground">{dateTime(new Date(hover.b.at).toISOString())}</p>
			{#if hover.b.msg}<p class="mt-0.5 break-words">{hover.b.msg}</p>{/if}
		</div>
	{/if}
</div>
