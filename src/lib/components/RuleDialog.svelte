<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { LoaderCircle } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import Switch from './Switch.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import { CHANNEL_LABEL, KIND_LABEL } from '#lib/monitors.ts';
	import type { Channel, MonitorKind, Rule, Source } from '#lib/types.ts';

	let {
		open = $bindable(false),
		rule = null,
		channels,
		sources,
		tags
	}: { open: boolean; rule?: Rule | null; channels: Channel[]; sources: Pick<Source, 'id' | 'name'>[]; tags: string[] } = $props();

	const KINDS = Object.keys(KIND_LABEL) as MonitorKind[];

	let name = $state('');
	let sourceIds = $state<string[]>([]);
	let kinds = $state<MonitorKind[]>([]);
	let ruleTags = $state('');
	let names = $state('');
	let channelIds = $state<string[]>([]);
	let reminderMin = $state('');
	let exclusive = $state(false);
	let enabled = $state(true);
	let saving = $state(false);

	$effect(() => {
		if (open)
			untrack(() => {
				name = rule?.name ?? '';
				sourceIds = rule?.match.sourceIds ?? [];
				kinds = rule?.match.kinds ?? [];
				ruleTags = (rule?.match.tags ?? []).join(', ');
				names = (rule?.match.names ?? []).join(', ');
				channelIds = rule?.channelIds ?? [];
				reminderMin = rule?.reminderMin == null ? '' : String(rule.reminderMin);
				exclusive = rule?.exclusive ?? false;
				enabled = rule?.enabled ?? true;
			});
	});

	const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		const body = { name: name || 'Rule', match: { sourceIds, kinds, tags: ruleTags, names }, channelIds, reminderMin: reminderMin.trim() === '' ? null : reminderMin, exclusive, enabled };
		try {
			if (rule) await api.put(`/api/rules/${rule.id}`, body);
			else await api.post('/api/rules', body);
			open = false;
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	const chip = (on: boolean) => `flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[0.8125rem] ${on ? 'border-primary bg-primary-soft' : 'border-border'}`;
</script>

<Dialog bind:open title={rule ? 'Edit rule' : 'Add a rule'} description="Alerts about monitors that match go to these channels, and remind on this schedule. Leave a part empty to match anything." width="max-w-2xl">
	<form id="rule-form" class="space-y-5" onsubmit={save}>
		<div>
			<label class="label" for="r-name">Name</label>
			<input id="r-name" class="input" placeholder="Public sites by text" bind:value={name} />
		</div>
		{#if sources.length}
			<div>
				<p class="label">From these connections</p>
				<div class="flex flex-wrap gap-1.5">
					{#each sources as s (s.id)}<label class={chip(sourceIds.includes(s.id))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={sourceIds.includes(s.id)} onchange={() => (sourceIds = toggle(sourceIds, s.id))} />{s.name}</label>{/each}
				</div>
			</div>
		{/if}
		<div>
			<p class="label">Of these kinds</p>
			<div class="flex flex-wrap gap-1.5">
				{#each KINDS as k (k)}<label class={chip(kinds.includes(k))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={kinds.includes(k)} onchange={() => (kinds = toggle(kinds, k))} />{KIND_LABEL[k]}</label>{/each}
			</div>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<label class="label" for="r-tags">With any of these tags</label>
				<input id="r-tags" class="input" list="r-tag-list" placeholder="critical" bind:value={ruleTags} />
				<datalist id="r-tag-list">{#each tags as t (t)}<option value={t}></option>{/each}</datalist>
			</div>
			<div>
				<label class="label" for="r-names">Named like</label>
				<input id="r-names" class="input font-mono text-xs" placeholder="jelly*, *-db" bind:value={names} />
			</div>
		</div>
		<div>
			<p class="label">Send to</p>
			<div class="flex flex-wrap gap-1.5">
				{#each channels as c (c.id)}<label class={chip(channelIds.includes(c.id))}><input type="checkbox" class="accent-[var(--color-primary)]" checked={channelIds.includes(c.id)} onchange={() => (channelIds = toggle(channelIds, c.id))} />{c.name}<span class="text-xs text-muted-foreground">{CHANNEL_LABEL[c.kind]}</span></label>{:else}<p class="text-xs text-muted-foreground">Add a channel first.</p>{/each}
			</div>
		</div>
		<div>
			<label class="label" for="r-remind">Remind while down</label>
			<div class="relative max-w-56"><input id="r-remind" class="input pr-20" inputmode="numeric" placeholder="the default" bind:value={reminderMin} /><span class="pointer-events-none absolute top-2 right-3 text-xs text-muted-foreground">minutes</span></div>
			<p class="mt-1 text-xs text-muted-foreground">Blank: the default in Settings. 0: never. When several rules match, the most frequent wins; a monitor can still set its own.</p>
		</div>
		<div class="divide-y divide-border rounded-lg border border-border">
			<div class="flex items-center justify-between gap-4 p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Only these channels</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Off: these channels as well as the defaults. On: instead of the defaults (e.g. a noisy tag to email only).</span>
				</span>
				<Switch bind:checked={exclusive} label="Only these channels" />
			</div>
			<div class="flex items-center justify-between gap-4 p-3"><span class="text-[0.8125rem] font-medium">On</span><Switch bind:checked={enabled} label="On" /></div>
		</div>
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="rule-form" disabled={saving || (!channelIds.length && (exclusive || reminderMin.trim() === ''))}>{#if saving}<LoaderCircle class="animate-spin" />{/if}Save rule</button>
	{/snippet}
</Dialog>
