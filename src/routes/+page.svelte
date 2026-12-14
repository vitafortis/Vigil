<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { Activity, BellOff, CalendarClock, Check, ChevronRight, EyeOff, Pause, Play, Plus, Search, Settings, Sparkles, Tag, Trash2, X } from '@lucide/svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import StatusDot from '#lib/components/StatusDot.svelte';
	import KindIcon from '#lib/components/KindIcon.svelte';
	import Beats from '#lib/components/Beats.svelte';
	import MonitorDialog from '#lib/components/MonitorDialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { pct, since } from '#lib/client/format.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import { KIND_LABEL, STATUS_LABEL, STATUS_ORDER, projectOf, target } from '#lib/monitors.ts';
	import { canEditMonitors } from '#lib/access.ts';
	import type { MonitorStatus, MonitorSummary } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const editor = $derived(canEditMonitors(session.viewer?.role));
	const params = $derived(page.url.searchParams);
	let q = $state(page.url.searchParams.get('q') ?? '');
	const status = $derived(params.get('status') ?? '');
	const source = $derived(params.get('source') ?? '');
	const tag = $derived(params.get('tag') ?? '');

	let adding = $state(page.url.searchParams.has('add'));
	$effect(() => {
		if (params.has('add')) adding = true;
	});

	function setParam(key: string, value: string) {
		const u = new URL(page.url.href);
		if (value) u.searchParams.set(key, value);
		else u.searchParams.delete(key);
		u.searchParams.delete('add');
		goto(u, { replace: true, reset: false });
	}

	const byId = $derived(new Map(data.monitors.map((m) => [m.id, m])));
	const live = $derived(data.monitors.filter((m) => !m.goneAt && (m.enabled || !m.discovered || m.ignored)));
	const waiting = $derived(data.monitors.filter((m) => m.discovered && !m.enabled && !m.ignored && !m.goneAt));
	const gone = $derived(data.monitors.filter((m) => m.goneAt));
	const allTags = $derived([...new Set(live.flatMap((m) => m.tags))].sort());

	const counts = $derived.by(() => {
		const c: Record<MonitorStatus, number> = { up: 0, down: 0, partial: 0, pending: 0, maintenance: 0, paused: 0, unknown: 0 };
		for (const m of live) if (!m.ignored) c[m.status]++;
		return c;
	});
	/** Down on its own account (the ones you'd be told about), and those down because of them. */
	const roots = $derived(live.filter((m) => m.status === 'down' && !m.causeId && m.enabled));

	const shown = $derived.by(() => {
		const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
		return live
			.filter((m) => {
				if (status === 'ignored') return m.ignored;
				if (m.ignored) return false;
				if (status && !(status === 'down' ? ['down', 'partial', 'pending'] : status === 'pending' ? ['partial', 'pending'] : [status]).includes(m.status)) return false;
				if (source && m.sourceId !== source) return false;
				if (tag && !m.tags.includes(tag)) return false;
				const hay = `${m.name} ${target(m)} ${m.tags.join(' ')} ${KIND_LABEL[m.kind]} ${m.facts.project ?? ''}`.toLowerCase();
				return words.every((w) => hay.includes(w));
			})
			.sort(order);
	});

	function order(a: MonitorSummary, b: MonitorSummary) {
		return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.causeId ? 1 : 0) - (b.causeId ? 1 : 0) || a.name.localeCompare(b.name);
	}

	/** Containers fold under their compose project's row; a project shows when any of its containers matches. */
	const projects = $derived(new Map(live.filter((m) => m.kind === 'arcane-project').map((m) => [`${m.sourceId}/${m.externalId}`, m])));
	const rows = $derived.by(() => {
		const children = new Map<string, MonitorSummary[]>();
		const top: MonitorSummary[] = [];
		for (const m of shown) {
			const ext = projectOf(m);
			const p = ext ? projects.get(`${m.sourceId}/${ext}`) : undefined;
			if (p && (!p.ignored || status === 'ignored')) children.set(p.id, [...(children.get(p.id) ?? []), m]);
			else top.push(m);
		}
		for (const id of children.keys()) if (!top.some((m) => m.id === id)) top.push(byId.get(id)!);
		return { top: top.sort(order), children };
	});
	// Open while something in it is wrong, or while filtering; otherwise as you left it.
	let expanded = $state<Record<string, boolean>>({});
	const isOpen = (p: MonitorSummary) => expanded[p.id] ?? (p.status !== 'up' || !!(q.trim() || status || tag));

	let selected = $state<string[]>([]);
	/** Rows in the order they're on screen, for select all and shift-click ranges. */
	const visibleIds = $derived(rows.top.flatMap((m) => [m.id, ...(isOpen(m) ? (rows.children.get(m.id) ?? []).map((c) => c.id) : [])]));
	const goneIds = $derived(gone.map((m) => m.id));
	let anchor: string | null = null;
	/** A click toggles one; shift-click sets everything from the last one clicked to this one. */
	function pick(e: MouseEvent, id: string, order: string[]) {
		const on = !selected.includes(id);
		const from = anchor ? order.indexOf(anchor) : -1;
		const ids = e.shiftKey && from >= 0 ? order.slice(Math.min(from, order.indexOf(id)), Math.max(from, order.indexOf(id)) + 1) : [id];
		selected = on ? [...new Set([...selected, ...ids])] : selected.filter((x) => !ids.includes(x));
		anchor = id;
	}
	function pickAll(ids: string[]) {
		const all = ids.every((id) => selected.includes(id));
		selected = all ? selected.filter((x) => !ids.includes(x)) : [...new Set([...selected, ...ids])];
	}

	async function bulk(action: string, ids: string[], extra: Record<string, string> = {}) {
		if (action === 'delete') {
			const ok = await confirmAction({ title: `Delete ${ids.length} monitor${ids.length === 1 ? '' : 's'}?`, body: 'Their history goes too. Monitors a connection still lists are skipped: ignore those instead.', confirmLabel: 'Delete', danger: true });
			if (!ok) return;
		}
		try {
			const r = await api.post<{ changed: number }>('/api/monitors/bulk', { action, ids, ...extra });
			toast('success', `${r.changed} changed`);
			selected = [];
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't change them", errorMessage(err));
		}
	}

	async function addTag() {
		const t = prompt('Tag to add to the selected monitors');
		if (t?.trim()) bulk('tag', selected, { tag: t });
	}

	const sourceName = (id: string | null) => data.sources.find((s) => s.id === id)?.name;
	const causeName = (m: MonitorSummary) => (m.causeId ? (byId.get(m.causeId)?.name ?? 'a dependency') : null);
	const affectedBy = (id: string) => live.filter((x) => x.causeId === id);
</script>

{#snippet row(m: MonitorSummary, kids: number, nested = false)}
	{@const cause = causeName(m)}
	{@const affected = !m.causeId && m.status === 'down' ? affectedBy(m.id).length : 0}
	<div class="group flex items-center gap-3 py-2.5 pr-3 sm:pr-4 {nested ? 'pl-9 sm:pl-14' : 'pl-3 sm:pl-4'} {m.causeId || nested ? 'bg-surface/50' : ''}">
		{#if editor}
			<input type="checkbox" class="accent-[var(--color-primary)] {selected.length ? '' : 'mouse:opacity-0 mouse:group-hover:opacity-100'}" checked={selected.includes(m.id)} onclick={(e) => pick(e, m.id, visibleIds)} aria-label="Select {m.name}" />
		{/if}
		{#if kids}
			<button class="-mx-1 rounded p-0.5 text-muted-foreground hover:text-foreground" aria-expanded={isOpen(m)} aria-label="{isOpen(m) ? 'Hide' : 'Show'} {m.name}'s containers" onclick={() => (expanded[m.id] = !isOpen(m))}>
				<ChevronRight class="size-3.5 transition-transform {isOpen(m) ? 'rotate-90' : ''}" />
			</button>
		{:else if !nested && rows.children.size}
			<span class="-mx-1 w-[18px] shrink-0"></span>
		{/if}
		<StatusDot status={m.status} />
		<a href="/m/{m.id}" class="min-w-0 flex-1">
			<span class="flex items-center gap-2">
				<span class="truncate text-[0.8125rem] font-medium {m.causeId ? 'text-muted-foreground' : ''}">{m.name}</span>
				<KindIcon kind={m.kind} class="size-3.5" />
				{#if m.config.channels && !m.config.channels.length}<span title="Sends no notifications"><BellOff class="size-3.5 text-muted-foreground" /></span>{/if}
				{#each m.tags.slice(0, 3) as t (t)}<span class="badge max-sm:hidden">{t}</span>{/each}
			</span>
			<span class="block truncate text-xs text-muted-foreground">
				{#if m.status === 'partial'}
					<span class="text-warning">{m.lastMessage}</span>{#if m.statusSince}{' · '}{since(m.statusSince)}{/if}
				{:else if m.status === 'down' || m.status === 'pending' || (m.status === 'unknown' && m.causeId)}
					<span class={m.causeId ? '' : 'text-danger'}>{cause ? `Because ${cause} is down` : m.lastMessage}</span>{#if m.statusSince && m.status === 'down'}{' · '}{since(m.statusSince)}{/if}{#if affected}{' · '}<span class="font-medium text-foreground">{affected} affected</span>{/if}
				{:else}
					{target(m)}{#if m.status === 'paused'}{' · paused'}{/if}
				{/if}
			</span>
		</a>
		<Beats beats={m.beats} slots={30} class="w-40 shrink-0 max-lg:hidden xl:w-56" />
		<span class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums max-sm:hidden" title="Uptime, last 24 hours">{pct(m.uptime24h)}</span>
		<span class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums max-md:hidden" title="Last response time">{m.lastLatencyMs != null && m.status === 'up' ? `${m.lastLatencyMs} ms` : ''}</span>
	</div>
{/snippet}

<svelte:head><title>{counts.down ? `(${roots.length || counts.down} down) ` : ''}Monitors · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Monitors" description="{live.filter((m) => !m.ignored && m.enabled).length} watched{data.sources.length ? ` · ${data.sources.length} connection${data.sources.length === 1 ? '' : 's'}` : ''}">
		{#snippet actions()}
			{#if editor}<button class="btn btn-primary" onclick={() => (adding = true)}><Plus />Add monitor</button>{/if}
		{/snippet}
	</PageHeader>

	<div class="space-y-5 px-4 pb-12 sm:px-8">
		<!-- What needs attention, worst first. -->
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
			{#each [{ k: 'down', label: 'Down', n: roots.length, sub: counts.down > roots.length ? `+${counts.down - roots.length} because of them` : '', tone: 'text-danger' }, { k: 'pending', label: 'Partial · failing', n: counts.partial + counts.pending, sub: counts.partial ? `${counts.partial} project${counts.partial === 1 ? '' : 's'} partly down` : 'Not yet down', tone: 'text-warning' }, { k: 'up', label: 'Up', n: counts.up, sub: '', tone: '' }, { k: 'paused', label: 'Paused · maintenance', n: counts.paused + counts.maintenance, sub: '', tone: 'text-muted-foreground' }] as t (t.k)}
				<button class="card p-4 text-left transition-colors hover:bg-surface {status === t.k ? 'ring-2 ring-primary/40' : ''}" onclick={() => setParam('status', status === t.k ? '' : t.k)}>
					<p class="text-xs font-medium text-muted-foreground">{t.label}</p>
					<p class="mt-1 text-2xl font-semibold tabular-nums {t.n ? t.tone : ''}">{t.n}</p>
					<p class="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">{t.sub || '\u00a0'}</p>
				</button>
			{/each}
		</div>

		{#if data.maintenance.length}
			<div class="card flex items-center gap-3 border-info/30 bg-info/5 px-4 py-3 text-[0.8125rem]">
				<CalendarClock class="size-4 shrink-0 text-info" />
				<span class="min-w-0 flex-1">Maintenance now: {data.maintenance.map((w) => w.title).join(', ')}. Checks still run; alerts don't.</span>
				<a class="text-xs font-medium text-info hover:underline" href="/maintenance">Maintenance →</a>
			</div>
		{/if}

		{#if waiting.length}
			<section class="card border-primary/30">
				<div class="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
					<Sparkles class="size-4 text-primary" />
					<div class="min-w-0 flex-1">
						<p class="text-[0.8125rem] font-medium">{waiting.length} new from your connections</p>
						<p class="text-xs text-muted-foreground">Found by discovery, not watched yet. Watch them, or ignore the ones you don't care about.</p>
					</div>
					{#if editor}
						<button class="btn btn-ghost btn-sm" onclick={() => bulk('ignore', waiting.map((m) => m.id))}><EyeOff />Ignore all</button>
						<button class="btn btn-primary btn-sm" onclick={() => bulk('monitor', waiting.map((m) => m.id))}><Check />Watch all</button>
					{/if}
				</div>
				<div class="max-h-72 divide-y divide-border overflow-y-auto">
					{#each waiting as m (m.id)}
						<div class="flex items-center gap-3 px-4 py-2">
							<KindIcon kind={m.kind} />
							<span class="min-w-0 flex-1">
								<span class="block truncate text-[0.8125rem] font-medium">{m.name}</span>
								<span class="block truncate text-xs text-muted-foreground">{target(m)} · {sourceName(m.sourceId)}</span>
							</span>
							{#if editor}
								<button class="btn btn-secondary btn-sm" onclick={() => bulk('monitor', [m.id])}>Watch</button>
								<button class="btn btn-ghost btn-sm" onclick={() => bulk('ignore', [m.id])}>Ignore</button>
							{/if}
						</div>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Filters, one row. -->
		<div class="flex flex-wrap items-center gap-2">
			<div class="relative min-w-48 flex-1">
				<Search class="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
				<input class="input pl-9" placeholder="Filter by name, address, tag…" bind:value={q} oninput={() => setParam('q', q)} />
			</div>
			<select class="input w-auto" value={status} onchange={(e) => setParam('status', e.currentTarget.value)} aria-label="Status">
				<option value="">Any status</option>
				<option value="down">Down, partial or failing</option>
				{#each ['up', 'unknown', 'maintenance', 'paused'] as s (s)}<option value={s}>{STATUS_LABEL[s as MonitorStatus]}</option>{/each}
				<option value="ignored">Ignored</option>
			</select>
			{#if data.sources.length}
				<select class="input w-auto" value={source} onchange={(e) => setParam('source', e.currentTarget.value)} aria-label="Connection">
					<option value="">All connections</option>
					{#each data.sources as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
				{#if source && session.viewer?.role === 'admin'}
					<a class="btn btn-secondary btn-icon" href="/connections?edit={source}" title="{sourceName(source) ?? 'Connection'} settings" aria-label="{sourceName(source) ?? 'Connection'} settings"><Settings /></a>
				{/if}
			{/if}
			{#if allTags.length}
				<select class="input w-auto" value={tag} onchange={(e) => setParam('tag', e.currentTarget.value)} aria-label="Tag">
					<option value="">Any tag</option>
					{#each allTags as t (t)}<option>{t}</option>{/each}
				</select>
			{/if}
		</div>

		{#if selected.length && editor}
			<div class="sticky top-2 z-10 card flex flex-wrap items-center gap-2 px-3 py-2 shadow-surface-lg">
				<span class="text-[0.8125rem] font-medium">{selected.length} selected</span>
				<button class="btn btn-secondary btn-sm" onclick={() => bulk('pause', selected)}><Pause />Pause</button>
				<button class="btn btn-secondary btn-sm" onclick={() => bulk('monitor', selected)}><Play />Resume</button>
				<button class="btn btn-secondary btn-sm" onclick={addTag}><Tag />Tag</button>
				<button class="btn btn-secondary btn-sm" onclick={() => bulk('ignore', selected)}><EyeOff />Ignore</button>
				<button class="btn btn-danger-outline btn-sm" onclick={() => bulk('delete', selected)}><Trash2 />Delete</button>
				<button class="btn btn-ghost btn-icon btn-sm ml-auto" aria-label="Clear selection" onclick={() => (selected = [])}><X /></button>
			</div>
		{/if}

		{#if !data.monitors.length}
			<div class="card">
				<EmptyState icon={Activity} title="Nothing watched yet" body="Connect Pangolin and Arcane and Vigil finds your resources and containers by itself, or add a website, port, host or DNS name by hand.">
					{#snippet action()}
						<div class="flex flex-wrap justify-center gap-2">
							{#if session.viewer?.role === 'admin'}<a class="btn btn-primary" href="/connections?add">Connect Pangolin or Arcane</a>{/if}
							{#if editor}<button class="btn btn-secondary" onclick={() => (adding = true)}><Plus />Add a monitor</button>{/if}
						</div>
					{/snippet}
				</EmptyState>
			</div>
		{:else}
			<div class="card divide-y divide-border">
				{#if editor && visibleIds.length}
					{@const all = visibleIds.every((id) => selected.includes(id))}
					<label class="flex items-center gap-3 py-2 pr-3 pl-3 text-xs text-muted-foreground sm:pr-4 sm:pl-4">
						<input type="checkbox" class="accent-[var(--color-primary)]" checked={all} indeterminate={!all && visibleIds.some((id) => selected.includes(id))} onchange={() => pickAll(visibleIds)} />
						<span>{all ? 'Clear' : 'Select'} all {visibleIds.length} shown<span class="max-sm:hidden">{' · '}shift-click to select a range</span></span>
					</label>
				{/if}
				{#each rows.top as m (m.id)}
					{@const kids = rows.children.get(m.id) ?? []}
					{@render row(m, kids.length)}
					{#if kids.length && isOpen(m)}
						{#each kids as c (c.id)}{@render row(c, 0, true)}{/each}
					{/if}				{:else}
					<p class="px-4 py-8 text-center text-[0.8125rem] text-muted-foreground">Nothing matches.</p>
				{/each}
			</div>
		{/if}

		{#if gone.length}
			<details class="card">
				<summary class="cursor-pointer px-4 py-3 text-[0.8125rem] font-medium">{gone.length} no longer listed by their connection</summary>
				<div class="divide-y divide-border border-t border-border">
					{#if editor}
						{@const all = goneIds.every((id) => selected.includes(id))}
						<div class="flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground">
							<label class="flex flex-1 items-center gap-3"><input type="checkbox" class="accent-[var(--color-primary)]" checked={all} indeterminate={!all && goneIds.some((id) => selected.includes(id))} onchange={() => pickAll(goneIds)} />{all ? 'Clear' : 'Select'} all {gone.length}</label>
							<button class="btn btn-danger-outline btn-sm" onclick={() => bulk('delete', goneIds)}><Trash2 />Delete all</button>
						</div>
					{/if}
					{#each gone as m (m.id)}
						<div class="flex items-center gap-3 px-4 py-2">
							{#if editor}<input type="checkbox" class="accent-[var(--color-primary)]" checked={selected.includes(m.id)} onclick={(e) => pick(e, m.id, goneIds)} aria-label="Select {m.name}" />{/if}
							<KindIcon kind={m.kind} />
							<a href="/m/{m.id}" class="min-w-0 flex-1 truncate text-[0.8125rem]">{m.name} <span class="text-xs text-muted-foreground">· {sourceName(m.sourceId)} · gone {since(m.goneAt)} ago</span></a>
							{#if editor}<button class="btn btn-ghost btn-sm" onclick={() => bulk('delete', [m.id])}><Trash2 />Delete</button>{/if}
						</div>
					{/each}
				</div>
			</details>
		{/if}
	</div>
</div>

<MonitorDialog bind:open={adding} monitors={data.monitors} channels={data.channels} defaults={data.defaults} onsaved={(m) => goto(`/m/${m.id}`)} />
