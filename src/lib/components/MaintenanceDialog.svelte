<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { LoaderCircle } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import KindIcon from './KindIcon.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import type { Maintenance, Monitor, Source } from '#lib/types.ts';

	let {
		open = $bindable(false),
		window: w = null,
		monitors,
		sources,
		tags
	}: { open: boolean; window?: Maintenance | null; monitors: Pick<Monitor, 'id' | 'name' | 'kind'>[]; sources: Pick<Source, 'id' | 'name'>[]; tags: string[] } = $props();

	const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

	/** "2026-12-05T03:00" in local time, for datetime-local inputs. */
	const local = (iso: string | null | undefined, plusMin = 0) => {
		const d = iso ? new Date(iso) : new Date(Date.now() + plusMin * 60_000);
		d.setSeconds(0, 0);
		return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	};

	let title = $state('');
	let repeat = $state<Maintenance['repeat']>('once');
	let start = $state('');
	let end = $state('');
	let time = $state('03:00');
	let durationMin = $state('60');
	let days = $state<number[]>([0]);
	let all = $state(false);
	let monitorIds = $state<string[]>([]);
	let sourceIds = $state<string[]>([]);
	let scopeTags = $state<string[]>([]);
	let filter = $state('');
	let saving = $state(false);

	$effect(() => {
		if (open)
			untrack(() => {
				title = w?.title ?? '';
				repeat = w?.repeat ?? 'once';
				start = local(w?.start);
				end = w?.end ? local(w.end) : local(null, 60);
				time = w?.time ?? '03:00';
				durationMin = String(w?.durationMin ?? 60);
				days = w?.days.length ? w.days : [0];
				all = w?.scope.all ?? false;
				monitorIds = w?.scope.monitorIds ?? [];
				sourceIds = w?.scope.sourceIds ?? [];
				scopeTags = w?.scope.tags ?? [];
				filter = '';
			});
	});

	const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
	const chip = (on: boolean) => `flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[0.8125rem] ${on ? 'border-primary bg-primary-soft' : 'border-border'}`;

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		const body = {
			title,
			repeat,
			start: repeat === 'once' && start ? new Date(start).toISOString() : null,
			end: repeat === 'once' && end ? new Date(end).toISOString() : null,
			time,
			durationMin,
			days,
			scope: { all, monitorIds, sourceIds, tags: scopeTags },
			enabled: w?.enabled ?? true
		};
		try {
			if (w) await api.put(`/api/maintenance/${w.id}`, body);
			else await api.post('/api/maintenance', body);
			open = false;
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	const shown = $derived(monitors.filter((m) => monitorIds.includes(m.id) || (filter && m.name.toLowerCase().includes(filter.toLowerCase()))).slice(0, 50));
</script>

<Dialog bind:open title={w ? 'Edit maintenance' : 'Plan maintenance'} description="Checks keep running; nothing alerts, and status pages say it's maintenance." width="max-w-2xl">
	<form id="mw-form" class="space-y-5" onsubmit={save}>
		<div>
			<label class="label" for="mw-title">What's happening</label>
			<input id="mw-title" class="input" placeholder="NAS update, server reboot…" bind:value={title} required />
		</div>

		<div class="flex rounded-lg border border-border p-0.5">
			{#each [['once', 'Once'], ['daily', 'Every day'], ['weekly', 'Every week']] as [v, label] (v)}
				<button type="button" class="flex-1 rounded-md px-3 py-1.5 text-xs font-medium {repeat === v ? 'bg-accent text-foreground shadow-surface' : 'text-muted-foreground'}" onclick={() => (repeat = v as Maintenance['repeat'])}>{label}</button>
			{/each}
		</div>

		{#if repeat === 'once'}
			<div class="grid gap-4 sm:grid-cols-2">
				<div>
					<label class="label" for="mw-start">From</label>
					<input id="mw-start" class="input" type="datetime-local" bind:value={start} required />
				</div>
				<div>
					<label class="label" for="mw-end">Until <span class="font-normal text-muted-foreground">· blank: until you end it</span></label>
					<input id="mw-end" class="input" type="datetime-local" bind:value={end} />
				</div>
			</div>
		{:else}
			<div class="grid grid-cols-2 gap-4">
				<div>
					<label class="label" for="mw-time">Starts at</label>
					<input id="mw-time" class="input" type="time" bind:value={time} required />
				</div>
				<div>
					<label class="label" for="mw-dur">For (minutes)</label>
					<input id="mw-dur" class="input" inputmode="numeric" bind:value={durationMin} />
				</div>
			</div>
			{#if repeat === 'weekly'}
				<div class="flex flex-wrap gap-1.5">
					{#each DAYS as d, i (d)}<label class={chip(days.includes(i))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={days.includes(i)} onchange={() => (days = toggle(days, i))} />{d}</label>{/each}
				</div>
			{/if}
			<p class="text-xs text-muted-foreground">In Vigil's time zone (the container's TZ).</p>
		{/if}

		<div class="space-y-3">
			<p class="label mb-0">Covers</p>
			<label class={chip(all)}><input type="checkbox" class="accent-[var(--color-primary)]" bind:checked={all} />Everything</label>
			{#if !all}
				{#if sources.length}
					<div class="flex flex-wrap gap-1.5">
						{#each sources as s (s.id)}<label class={chip(sourceIds.includes(s.id))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={sourceIds.includes(s.id)} onchange={() => (sourceIds = toggle(sourceIds, s.id))} />All from {s.name}</label>{/each}
					</div>
				{/if}
				{#if tags.length}
					<div class="flex flex-wrap gap-1.5">
						{#each tags as t (t)}<label class={chip(scopeTags.includes(t))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={scopeTags.includes(t)} onchange={() => (scopeTags = toggle(scopeTags, t))} />Tagged {t}</label>{/each}
					</div>
				{/if}
				<div>
					<input class="input h-8 text-xs" placeholder="Find monitors to add…" bind:value={filter} />
					<div class="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto">
						{#each shown as m (m.id)}
							<label class="flex items-center gap-2 rounded px-2 py-1 text-[0.8125rem] hover:bg-surface"><input type="checkbox" class="accent-[var(--color-primary)]" checked={monitorIds.includes(m.id)} onchange={() => (monitorIds = toggle(monitorIds, m.id))} /><KindIcon kind={m.kind} class="size-3.5" />{m.name}</label>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="mw-form" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{/if}Save</button>
	{/snippet}
</Dialog>
