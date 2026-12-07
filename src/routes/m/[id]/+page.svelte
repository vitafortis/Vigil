<script lang="ts">
	import { untrack } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { ArrowLeft, BellRing, CalendarClock, ExternalLink, EyeOff, LoaderCircle, Lock, Pause, Pencil, Play, RefreshCw, Trash2 } from '@lucide/svelte';
	import StatusBadge from '#lib/components/StatusBadge.svelte';
	import StatusDot from '#lib/components/StatusDot.svelte';
	import KindIcon from '#lib/components/KindIcon.svelte';
	import Beats from '#lib/components/Beats.svelte';
	import ResponseChart, { type Point } from '#lib/components/ResponseChart.svelte';
	import MonitorDialog from '#lib/components/MonitorDialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { ago, dateTime, pct, since, span } from '#lib/client/format.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import { CHANNEL_LABEL, KIND_LABEL, STATUS_LABEL, target } from '#lib/monitors.ts';
	import { canEditMonitors } from '#lib/access.ts';
	import type { Beat } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const m = $derived(data.monitor);
	const editor = $derived(canEditMonitors(session.viewer?.role));

	let editing = $state(false);
	let checking = $state(false);

	const RANGES = ['1h', '24h', '7d', '30d', '90d'] as const;
	// A monitor younger than a day has too little to fill 24 hours.
	let range = $state<(typeof RANGES)[number]>(untrack(() => (Date.now() - Date.parse(data.monitor.createdAt) < 86400_000 ? '1h' : '24h')));
	let points = $state<Point[]>([]);
	let win = $state({ from: Date.now() - 86400_000, to: Date.now() });

	const SPANS = { '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000, '30d': 30 * 86400_000, '90d': 90 * 86400_000 };

	async function loadHistory() {
		const r = range;
		const res = await api.get<{ kind: 'beats'; points: Beat[] } | { kind: 'hourly'; points: { hour: number; up: number; down: number; avgMs: number | null }[] }>(`/api/monitors/${m.id}/history?range=${r}`);
		win = { from: Date.now() - SPANS[r], to: Date.now() };
		points =
			res.kind === 'beats'
				? res.points.filter((b) => b.s !== 3).map((b) => ({ t: b.at, ms: b.s === 0 ? null : b.ms, down: b.s === 0 ? 1 : 0, total: 1 }))
				: res.points.map((h) => ({ t: h.hour + 1800_000, ms: h.avgMs, down: h.down, total: h.up + h.down }));
	}

	// Again when the range changes, and with each refresh of the page.
	$effect(() => {
		void range;
		void data.monitor.lastCheckAt;
		loadHistory().catch(() => {});
	});

	async function checkNow() {
		checking = true;
		try {
			const r = await api.post<{ result: { ok: boolean | null; message: string } }>(`/api/monitors/${m.id}/check`);
			toast(r.result.ok ? 'success' : 'error', r.result.ok ? 'Up' : r.result.ok === false ? 'Down' : 'No answer', r.result.message);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't check", errorMessage(err));
		}
		checking = false;
	}

	async function set(change: Record<string, boolean>, done: string) {
		try {
			await api.patch(`/api/monitors/${m.id}`, change);
			toast('success', done);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't change it", errorMessage(err));
		}
	}

	async function remove() {
		const ok = await confirmAction({ title: `Delete ${m.name}?`, body: 'Its history goes too.', confirmLabel: 'Delete', danger: true });
		if (!ok) return;
		try {
			await api.del(`/api/monitors/${m.id}`);
			goto('/');
		} catch (err) {
			toast('error', "Couldn't delete it", errorMessage(err));
		}
	}

	const avgMs = $derived.by(() => {
		const ms = data.beats.filter((b) => b.ms != null && b.s === 1).map((b) => b.ms!);
		return ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null;
	});
	const certDays = $derived(m.cert ? Math.floor((Date.parse(m.cert.expiresAt) - Date.now()) / 86400_000) : null);
	const href = $derived(m.config.url ?? (m.facts.address?.startsWith('http') ? m.facts.address : null));
	const eventTone = (s: string) => (s === 'down' ? 'text-danger' : s === 'partial' ? 'text-warning' : s === 'up' ? 'text-success' : s === 'maintenance' ? 'text-info' : 'text-muted-foreground');
</script>

<svelte:head><title>{m.name} · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<div class="relative">
		<div class="glow-top pointer-events-none absolute inset-x-0 -top-10 h-64"></div>
		<header class="relative px-4 pt-5 pb-4 sm:px-8 sm:pt-6">
			<a href="/" class="mb-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft class="size-3.5" />Monitors</a>
			<div class="flex flex-wrap items-start justify-between gap-4">
				<div class="min-w-0">
					<h1 class="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><StatusDot status={m.status} class="mt-1" /><span class="truncate">{m.name}</span></h1>
					<p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
						<span class="inline-flex items-center gap-1"><KindIcon kind={m.kind} class="size-3.5" />{KIND_LABEL[m.kind]}</span>
						{#if data.source}<span>· from <a class="hover:text-foreground" href="/connections">{data.source.name}</a></span>{/if}
						{#if target(m)}<span class="hash truncate">· {target(m)}</span>{/if}
						{#if href}<a class="hover:text-foreground" href={href} target="_blank" rel="noreferrer" aria-label="Open"><ExternalLink class="size-3.5" /></a>{/if}
					</p>
					{#if m.tags.length}<div class="mt-2 flex flex-wrap gap-1">{#each m.tags as t (t)}<a href="/?tag={t}" class="badge hover:text-foreground">{t}</a>{/each}</div>{/if}
				</div>
				{#if editor}
					<div class="flex flex-wrap items-center gap-2">
						{#if m.enabled}<button class="btn btn-secondary" disabled={checking} onclick={checkNow}>{#if checking}<LoaderCircle class="animate-spin" />{:else}<RefreshCw />{/if}Check now</button>{/if}
						{#if m.enabled}
							<button class="btn btn-secondary" onclick={() => set({ enabled: false }, 'Paused')}><Pause />Pause</button>
						{:else}
							<button class="btn btn-primary" onclick={() => set({ enabled: true }, m.ignored ? 'Watching it again' : 'Resumed')}><Play />{m.ignored || (m.discovered && !m.lastCheckAt) ? 'Watch' : 'Resume'}</button>
						{/if}
						<button class="btn btn-secondary" onclick={() => (editing = true)}><Pencil />Edit</button>
						{#if m.discovered && !m.goneAt}
							{#if !m.ignored}<button class="btn btn-ghost" title="Stop watching it, and don't bring it back at the next sync" onclick={() => set({ ignored: true }, 'Ignored')}><EyeOff />Ignore</button>{/if}
						{:else}
							<button class="btn btn-ghost hover:text-danger" onclick={remove}><Trash2 />Delete</button>
						{/if}
					</div>
				{/if}
			</div>
		</header>
	</div>

	<div class="space-y-5 px-4 pb-12 sm:px-8">
		<!-- Now: status, why, for how long. -->
		<section class="card p-5">
			<div class="flex flex-wrap items-center gap-3">
				<StatusBadge status={m.status} />
				<span class="text-[0.8125rem] text-muted-foreground">{m.statusSince ? `for ${since(m.statusSince)}` : ''}{m.lastCheckAt ? ` · checked ${ago(m.lastCheckAt)}` : ' · not checked yet'}{m.enabled ? ` · every ${span(m.intervalS)}` : ''}</span>
			</div>
			{#if data.cause}
				<p class="mt-3 text-[0.8125rem]">Down because <a class="font-medium text-primary hover:underline" href="/m/{data.cause.id}">{data.cause.name}</a> is {STATUS_LABEL[data.cause.status].toLowerCase()}. It's reported there, not on its own.</p>
			{/if}
			{#if m.lastMessage}<p class="mt-2 font-mono text-xs break-words {m.status === 'down' || m.status === 'pending' ? 'text-danger' : m.status === 'partial' ? 'text-warning' : 'text-muted-foreground'}">{m.lastMessage}</p>{/if}
			{#if m.goneAt}<p class="mt-2 text-xs text-warning">{data.source?.name ?? 'Its connection'} no longer lists it (since {dateTime(m.goneAt)}). Delete it if it's gone for good.</p>{/if}
			{#if data.windows.length}<p class="mt-2 flex items-center gap-1.5 text-xs text-info"><CalendarClock class="size-3.5" />In maintenance: {data.windows.map((w) => w.title).join(', ')}</p>{/if}
			<Beats beats={data.beats} slots={90} class="mt-4" />
		</section>

		<!-- Uptime and response, as figures. -->
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
			{#each [['24 hours', pct(data.uptime.h24)], ['7 days', pct(data.uptime.d7)], ['30 days', pct(data.uptime.d30)], ['90 days', pct(data.uptime.d90)], ['Response', avgMs != null ? `${avgMs} ms` : '—']] as [label, value] (label)}
				<div class="card p-4">
					<p class="text-xs font-medium text-muted-foreground">{label === 'Response' ? 'Average response' : `Uptime, ${label}`}</p>
					<p class="mt-1 text-xl font-semibold tabular-nums">{value}</p>
				</div>
			{/each}
			<div class="card p-4">
				<p class="flex items-center gap-1 text-xs font-medium text-muted-foreground"><Lock class="size-3" />Certificate</p>
				{#if m.cert && certDays !== null}
					<p class="mt-1 text-xl font-semibold tabular-nums {certDays < 7 ? 'text-danger' : certDays < 14 ? 'text-warning' : ''}">{certDays < 0 ? 'Expired' : `${certDays} days`}</p>
					<p class="truncate text-[0.6875rem] text-muted-foreground" title={m.cert.issuer ?? ''}>{m.cert.issuer ?? ''}</p>
				{:else}
					<p class="mt-1 text-xl font-semibold text-muted-foreground">—</p>
				{/if}
			</div>
		</div>

		<section class="card p-5">
			<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
				<h2 class="text-[0.9375rem] font-semibold tracking-tight">Response time</h2>
				<div class="flex rounded-lg border border-border p-0.5">
					{#each RANGES as r (r)}
						<button class="rounded-md px-2.5 py-1 text-xs font-medium {range === r ? 'bg-accent text-foreground shadow-surface' : 'text-muted-foreground hover:text-foreground'}" onclick={() => (range = r)}>{r}</button>
					{/each}
				</div>
			</div>
			<ResponseChart {points} from={win.from} to={win.to} />
		</section>

		<div class="grid gap-5 lg:grid-cols-2">
			<section class="card">
				<h2 class="border-b border-border px-5 py-3 text-[0.9375rem] font-semibold tracking-tight">History</h2>
				<div class="max-h-96 divide-y divide-border overflow-y-auto">
					{#each data.events as e (e.id)}
						<div class="px-5 py-2.5">
							<p class="text-[0.8125rem]">
								<span class="font-medium {eventTone(e.to)}">{STATUS_LABEL[e.to]}</span>
								{#if e.to === 'up' && (e.from === 'down' || e.from === 'partial') && e.durationS}<span class="text-muted-foreground"> after {span(e.durationS)} {e.from === 'partial' ? 'partly down' : 'down'}</span>{/if}
								<span class="text-xs text-muted-foreground"> · {dateTime(e.at)}</span>
							</p>
							{#if e.message && e.to !== 'up'}<p class="mt-0.5 font-mono text-[0.6875rem] break-words text-muted-foreground">{e.message}</p>{/if}
						</div>
					{:else}
						<p class="px-5 py-6 text-center text-xs text-muted-foreground">No changes yet.</p>
					{/each}
				</div>
			</section>

			<div class="space-y-5">
				{#if m.kind === 'arcane-project'}
					<section class="card p-5">
						<h2 class="text-[0.9375rem] font-semibold tracking-tight">Containers</h2>
						<p class="mt-0.5 text-xs text-muted-foreground">Up while none of these is down, down when all are, partial in between. Ignoring the project ignores them, and the ones added to it later.</p>
						<div class="mt-3 space-y-1">
							{#each data.containers as c (c.id)}
								<a href="/m/{c.id}" class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[0.8125rem] hover:bg-surface"><StatusDot status={c.status} /><KindIcon kind={c.kind} class="size-3.5" /><span class="min-w-0 flex-1 truncate">{c.name}</span>{#if c.ignored}<span class="text-xs text-muted-foreground">ignored</span>{/if}</a>
							{:else}
								<p class="text-xs text-muted-foreground">None.</p>
							{/each}
						</div>
					</section>
				{/if}
				<section class="card p-5">
					<h2 class="text-[0.9375rem] font-semibold tracking-tight">Depends on</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">{m.discovered ? 'Worked out at each sync from the connection.' : 'Set in Edit.'} When one of these is down, this is reported under it.</p>
					<div class="mt-3 space-y-1">
						{#each data.dependsOn as d (d.id)}
							<a href="/m/{d.id}" class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[0.8125rem] hover:bg-surface"><StatusDot status={d.status} /><KindIcon kind={d.kind} class="size-3.5" />{d.name}</a>
						{:else}
							<p class="text-xs text-muted-foreground">Nothing.</p>
						{/each}
					</div>
					{#if data.dependents.length}
						<h3 class="mt-4 text-xs font-medium text-muted-foreground">Depending on it ({data.dependents.length})</h3>
						<div class="mt-1 flex flex-wrap gap-1.5">
							{#each data.dependents.slice(0, 40) as d (d.id)}
								<a href="/m/{d.id}" class="badge gap-1.5 hover:text-foreground"><StatusDot status={d.status} />{d.name}</a>
							{/each}
						</div>
					{/if}
				</section>

				<section class="card p-5">
					<h2 class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><BellRing class="size-4 text-primary" />Notifies</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">{m.config.channels ? 'Its own channels.' : 'From the default channels and rules.'} {data.remindMin ? `Reminds every ${span(data.remindMin * 60)} while down.` : 'No reminders while down.'}</p>
					<div class="mt-3 flex flex-wrap gap-1.5">
						{#each data.notifies as c (c.id)}
							<span class="badge">{c.name}<span class="text-muted-foreground/70">{CHANNEL_LABEL[c.kind]}</span></span>
						{:else}
							<p class="text-xs text-warning">No channel: nobody is told when it goes down. <a class="underline" href="/notifications">Notifications</a></p>
						{/each}
					</div>
				</section>

				{#if Object.keys(m.facts).length}
					<section class="card p-5">
						<h2 class="text-[0.9375rem] font-semibold tracking-tight">From {data.source?.name ?? 'the connection'}</h2>
						<dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.8125rem]">
							{#each Object.entries(m.facts).filter(([k]) => k !== 'addresses') as [k, v] (k)}
								<dt class="text-muted-foreground capitalize">{k}</dt>
								<dd class="min-w-0 font-mono text-xs break-words">{v}</dd>
							{/each}
						</dl>
					</section>
				{/if}
			</div>
		</div>
	</div>
</div>

<MonitorDialog bind:open={editing} monitor={m} monitors={data.monitors} channels={data.channels} defaults={data.defaults} />
