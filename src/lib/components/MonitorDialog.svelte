<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { CircleCheck, CircleX, FlaskConical, LoaderCircle } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import Switch from './Switch.svelte';
	import KindIcon from './KindIcon.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import { CHANNEL_LABEL, KIND_LABEL } from '#lib/monitors.ts';
	import { reminderFor } from '#lib/routing.ts';
	import { span } from '#lib/client/format.ts';
	import type { Channel, Monitor, MonitorKind, Rule, Settings } from '#lib/types.ts';

	let {
		open = $bindable(false),
		monitor = null,
		monitors,
		channels,
		defaults,
		onsaved
	}: {
		open: boolean;
		/** Editing this one; null adds a new one. */
		monitor?: Monitor | null;
		/** For "depends on". */
		monitors: Pick<Monitor, 'id' | 'name' | 'kind'>[];
		channels: Pick<Channel, 'id' | 'name' | 'kind' | 'isDefault'>[];
		/** Settings' defaults, and the rules (which can set reminders). */
		defaults: Pick<Settings, 'intervalS' | 'retries' | 'timeoutS' | 'reminderMin'> & { rules: Rule[] };
		onsaved?: (m: Monitor) => void;
	} = $props();

	const MANUAL: { kind: MonitorKind; hint: string }[] = [
		{ kind: 'http', hint: 'A website or API answers' },
		{ kind: 'tcp', hint: 'A port accepts connections' },
		{ kind: 'ping', hint: 'A host answers ping' },
		{ kind: 'dns', hint: 'A name resolves' }
	];

	type Form = {
		kind: MonitorKind;
		name: string;
		url: string;
		method: string;
		headers: string;
		body: string;
		acceptStatus: string;
		keyword: string;
		keywordInvert: boolean;
		jsonPath: string;
		jsonExpected: string;
		maxRedirects: string;
		ignoreTls: boolean;
		certExpiryDays: string;
		checkPublic: boolean;
		checkPath: string;
		host: string;
		port: string;
		recordType: string;
		resolver: string;
		expected: string;
		healthMatters: boolean;
		intervalS: string;
		retries: string;
		timeoutS: string;
		reminderMin: string;
		tags: string;
		dependsOn: string[];
		ownChannels: boolean;
		channels: string[];
	};

	function toForm(m: Monitor | null): Form {
		const c = m?.config ?? {};
		return {
			kind: m?.kind ?? 'http',
			name: m?.name ?? '',
			url: c.url ?? '',
			method: c.method ?? 'GET',
			headers: Object.entries(c.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n'),
			body: c.body ?? '',
			acceptStatus: c.acceptStatus ?? '',
			keyword: c.keyword ?? '',
			keywordInvert: c.keywordInvert ?? false,
			jsonPath: c.jsonPath ?? '',
			jsonExpected: c.jsonExpected ?? '',
			maxRedirects: String(c.maxRedirects ?? (m?.kind === 'pangolin-resource' ? 0 : 5)),
			ignoreTls: c.ignoreTls ?? false,
			certExpiryDays: String(c.certExpiryDays ?? 14),
			checkPublic: c.checkPublic ?? true,
			checkPath: c.checkPath ?? '',
			host: c.host ?? '',
			port: c.port ? String(c.port) : '',
			recordType: c.recordType ?? 'A',
			resolver: c.resolver ?? '',
			expected: c.expected ?? '',
			healthMatters: c.healthMatters ?? true,
			intervalS: String(m?.intervalS ?? defaults.intervalS),
			retries: String(m?.retries ?? defaults.retries),
			timeoutS: String(m?.timeoutS ?? defaults.timeoutS),
			reminderMin: m?.reminderMin == null ? '' : String(m.reminderMin),
			tags: (m?.tags ?? []).join(', '),
			dependsOn: m?.dependsOn ?? [],
			ownChannels: !!c.channels,
			channels: c.channels ?? channels.filter((x) => x.isDefault).map((x) => x.id)
		};
	}

	let f = $state<Form>(toForm(null));
	let saving = $state(false);
	let testing = $state(false);
	let tested = $state<{ ok: boolean | null; message: string; latencyMs?: number | null } | null>(null);
	let advanced = $state(false);
	let depFilter = $state('');

	// Fill the form when it opens, and only then: the page refreshing underneath mustn't reset it.
	$effect(() => {
		if (open)
			untrack(() => {
				f = toForm(monitor);
			tested = null;
			advanced = !!monitor && !!(monitor.config.keyword || monitor.config.jsonPath || monitor.config.body || Object.keys(monitor.config.headers ?? {}).length);
				depFilter = '';
			});
	});

	const discovered = $derived(!!monitor?.discovered);
	const httpish = $derived(f.kind === 'http' || f.kind === 'pangolin-resource');
	/** What a blank reminder means for this monitor: its rules' or the default. */
	const ruleReminder = $derived(
		reminderFor({ name: f.name, kind: f.kind, sourceId: monitor?.sourceId ?? null, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), reminderMin: null }, defaults.rules, defaults.reminderMin)
	);

	function payload() {
		const headers = Object.fromEntries(
			f.headers
				.split('\n')
				.map((l) => l.split(/:(.*)/s).map((x) => x?.trim()))
				.filter(([k]) => k)
				.map(([k, v]) => [k, v ?? ''])
		);
		return {
			kind: f.kind,
			name: f.name,
			config: {
				url: f.url,
				method: f.method,
				headers,
				body: f.body,
				acceptStatus: f.acceptStatus,
				keyword: f.keyword,
				keywordInvert: f.keywordInvert,
				jsonPath: f.jsonPath,
				jsonExpected: f.jsonExpected,
				maxRedirects: f.maxRedirects,
				ignoreTls: f.ignoreTls,
				certExpiryDays: f.certExpiryDays,
				checkPublic: f.checkPublic,
				checkPath: f.checkPath,
				host: f.host,
				port: f.port,
				recordType: f.recordType,
				resolver: f.resolver,
				expected: f.expected,
				healthMatters: f.healthMatters,
				channels: f.ownChannels ? f.channels : null
			},
			intervalS: f.intervalS,
			retries: f.retries,
			timeoutS: f.timeoutS,
			reminderMin: f.reminderMin === '' ? null : f.reminderMin,
			tags: f.tags,
			dependsOn: f.dependsOn
		};
	}

	async function test() {
		testing = true;
		tested = null;
		try {
			tested = await api.post('/api/monitors/test', payload());
		} catch (err) {
			tested = { ok: false, message: errorMessage(err) };
		}
		testing = false;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		try {
			const r = monitor ? await api.patch<{ monitor: Monitor }>(`/api/monitors/${monitor.id}`, payload()) : await api.post<{ monitor: Monitor }>('/api/monitors', payload());
			toast('success', monitor ? 'Saved' : `Watching ${r.monitor.name}`);
			open = false;
			onsaved?.(r.monitor);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	const depChoices = $derived(
		monitors.filter((m) => m.id !== monitor?.id && (!depFilter || m.name.toLowerCase().includes(depFilter.toLowerCase()) || f.dependsOn.includes(m.id))).slice(0, 60)
	);
	const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
</script>

<Dialog bind:open title={monitor ? `Edit ${monitor.name}` : 'Add a monitor'} description={discovered ? `${KIND_LABEL[f.kind]} from a connection: its name and address follow the connection.` : undefined} width="max-w-2xl">
	<form id="monitor-form" class="space-y-5" onsubmit={save}>
		{#if !monitor}
			<div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
				{#each MANUAL as k (k.kind)}
					<button
						type="button"
						class="rounded-lg border p-2.5 text-left transition-colors {f.kind === k.kind ? 'border-primary bg-primary-soft' : 'border-border hover:bg-surface'}"
						onclick={() => ((f.kind = k.kind), (tested = null))}
					>
						<span class="flex items-center gap-1.5 text-[0.8125rem] font-medium"><KindIcon kind={k.kind} />{KIND_LABEL[k.kind]}</span>
						<span class="mt-0.5 block text-[0.6875rem] text-muted-foreground">{k.hint}</span>
					</button>
				{/each}
			</div>
		{/if}

		{#if !discovered}
			<div class="grid gap-4 sm:grid-cols-2">
				{#if f.kind === 'http'}
					<div class="sm:col-span-2">
						<label class="label" for="m-url">URL</label>
						<input id="m-url" class="input font-mono text-xs" placeholder="https://jellyfin.example.com/health" bind:value={f.url} required />
					</div>
				{:else}
					<div class={f.kind === 'tcp' ? '' : 'sm:col-span-2'}>
						<label class="label" for="m-host">{f.kind === 'dns' ? 'Name' : 'Host'}</label>
						<input id="m-host" class="input font-mono text-xs" placeholder={f.kind === 'dns' ? 'example.com' : '192.168.1.10 or nas.lan'} bind:value={f.host} required />
					</div>
					{#if f.kind === 'tcp'}
						<div>
							<label class="label" for="m-port">Port</label>
							<input id="m-port" class="input" inputmode="numeric" placeholder="5432" bind:value={f.port} required />
						</div>
					{/if}
				{/if}
				<div class="sm:col-span-2">
					<label class="label" for="m-name">Name <span class="font-normal text-muted-foreground">· optional</span></label>
					<input id="m-name" class="input" placeholder="Taken from the address" bind:value={f.name} />
				</div>
			</div>
		{/if}

		{#if f.kind === 'dns'}
			<div class="grid gap-4 sm:grid-cols-3">
				<div>
					<label class="label" for="m-rt">Record</label>
					<select id="m-rt" class="input" bind:value={f.recordType}>
						{#each ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA'] as t (t)}<option>{t}</option>{/each}
					</select>
				</div>
				<div>
					<label class="label" for="m-res">Resolver <span class="font-normal text-muted-foreground">· optional</span></label>
					<input id="m-res" class="input font-mono text-xs" placeholder="1.1.1.1" bind:value={f.resolver} />
				</div>
				<div>
					<label class="label" for="m-exp">Should contain <span class="font-normal text-muted-foreground">· optional</span></label>
					<input id="m-exp" class="input font-mono text-xs" placeholder="203.0.113.7" bind:value={f.expected} />
				</div>
			</div>
		{/if}

		{#if f.kind === 'pangolin-resource'}
			<div class="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Also check {monitor?.config.url ?? 'its address'} from here</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Pangolin's own health checks always count. This also catches DNS, certificate and Pangolin problems, the way a visitor would see them.</span>
				</span>
				<Switch bind:checked={f.checkPublic} label="Check the address" />
			</div>
			{#if f.checkPublic}
				<div>
					<label class="label" for="m-path">Health path <span class="font-normal text-muted-foreground">· optional</span></label>
					<input id="m-path" class="input font-mono text-xs" placeholder="/health" bind:value={f.checkPath} />
					<p class="mt-1 text-xs text-muted-foreground">Checked on the resource's address instead of its root. Yours: syncs keep the address up to date and leave this alone.</p>
				</div>
			{/if}
		{/if}

		{#if f.kind === 'arcane-container'}
			<div class="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Unhealthy counts as down</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">When the container has a Docker healthcheck. Off: only stopped, restarting or paused is down.</span>
				</span>
				<Switch bind:checked={f.healthMatters} label="Unhealthy counts as down" />
			</div>
		{/if}

		{#if httpish && (f.kind === 'http' || f.checkPublic)}
			<div class="rounded-lg border border-border">
				<button type="button" class="flex w-full items-center justify-between px-3 py-2.5 text-[0.8125rem] font-medium" onclick={() => (advanced = !advanced)}>
					HTTP options<span class="text-xs font-normal text-muted-foreground">{advanced ? 'Hide' : 'Method, headers, keyword, JSON, status codes, TLS'}</span>
				</button>
				{#if advanced}
					<div class="grid gap-4 border-t border-border p-3 sm:grid-cols-2">
						<div>
							<label class="label" for="m-method">Method</label>
							<select id="m-method" class="input" bind:value={f.method}>
								{#each ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as mth (mth)}<option>{mth}</option>{/each}
							</select>
						</div>
						<div>
							<label class="label" for="m-acc">Up when the status is</label>
							<input id="m-acc" class="input font-mono text-xs" placeholder={f.kind === 'pangolin-resource' ? '200-399,401,403' : '200-399'} bind:value={f.acceptStatus} />
						</div>
						<div class="sm:col-span-2">
							<label class="label" for="m-hdr">Headers <span class="font-normal text-muted-foreground">· one per line, Name: value</span></label>
							<textarea id="m-hdr" class="input min-h-16 py-2 font-mono text-xs" placeholder="Authorization: Bearer …" bind:value={f.headers}></textarea>
						</div>
						{#if !['GET', 'HEAD'].includes(f.method)}
							<div class="sm:col-span-2">
								<label class="label" for="m-body">Body</label>
								<textarea id="m-body" class="input min-h-16 py-2 font-mono text-xs" bind:value={f.body}></textarea>
							</div>
						{/if}
						<div>
							<label class="label" for="m-kw">Keyword</label>
							<input id="m-kw" class="input" placeholder="Text the page must contain" bind:value={f.keyword} />
							<label class="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" bind:checked={f.keywordInvert} class="accent-[var(--color-primary)]" />Down when it's there instead</label>
						</div>
						<div>
							<label class="label" for="m-jp">JSON path and value</label>
							<div class="flex gap-2">
								<input id="m-jp" class="input font-mono text-xs" placeholder="status" bind:value={f.jsonPath} />
								<input class="input font-mono text-xs" placeholder="ok" aria-label="Expected value" bind:value={f.jsonExpected} />
							</div>
						</div>
						<div>
							<label class="label" for="m-redir">Follow redirects</label>
							<input id="m-redir" class="input" inputmode="numeric" bind:value={f.maxRedirects} />
						</div>
						<div>
							<label class="label" for="m-cert">Warn before the certificate expires (days)</label>
							<input id="m-cert" class="input" inputmode="numeric" bind:value={f.certExpiryDays} />
						</div>
						<label class="flex items-center gap-2 text-[0.8125rem] sm:col-span-2"><input type="checkbox" bind:checked={f.ignoreTls} class="accent-[var(--color-primary)]" />Ignore TLS errors (self-signed certificates)</label>
					</div>
				{/if}
			</div>
		{/if}

		<div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
			<div>
				<label class="label" for="m-int">Every (seconds)</label>
				<input id="m-int" class="input" inputmode="numeric" bind:value={f.intervalS} />
			</div>
			<div>
				<label class="label" for="m-ret" title="Failed checks in a row before it counts as down">Down after</label>
				<div class="relative"><input id="m-ret" class="input pr-14" inputmode="numeric" bind:value={f.retries} /><span class="pointer-events-none absolute top-2 right-3 text-xs text-muted-foreground">fails</span></div>
			</div>
			<div>
				<label class="label" for="m-to">Timeout (s)</label>
				<input id="m-to" class="input" inputmode="numeric" bind:value={f.timeoutS} disabled={!httpish && !['tcp', 'ping', 'dns'].includes(f.kind)} />
			</div>
			<div>
				<label class="label" for="m-rem">Remind (min)</label>
				<input id="m-rem" class="input" inputmode="numeric" placeholder={ruleReminder ? String(ruleReminder) : 'never'} title={ruleReminder ? `Blank: every ${span(ruleReminder * 60)}, from Settings and rules` : 'Blank: never, from Settings and rules'} bind:value={f.reminderMin} />
			</div>
		</div>

		<div>
			<label class="label" for="m-tags">Tags</label>
			<input id="m-tags" class="input" placeholder="media, critical" bind:value={f.tags} />
			<p class="mt-1 text-xs text-muted-foreground">For filtering, notification rules and maintenance windows.</p>
		</div>

		{#if !discovered}
			<div>
				<p class="label">Depends on <span class="font-normal text-muted-foreground">· when one of these is down, this one is reported under it instead of on its own</span></p>
				<input class="input mb-1.5 h-8 text-xs" placeholder="Filter…" bind:value={depFilter} />
				<div class="max-h-36 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
					{#each depChoices as m (m.id)}
						<label class="flex items-center gap-2 rounded px-2 py-1 text-[0.8125rem] hover:bg-surface">
							<input type="checkbox" checked={f.dependsOn.includes(m.id)} onchange={() => (f.dependsOn = toggle(f.dependsOn, m.id))} class="accent-[var(--color-primary)]" />
							<KindIcon kind={m.kind} class="size-3.5" />{m.name}
						</label>
					{:else}
						<p class="px-2 py-1 text-xs text-muted-foreground">No other monitors yet.</p>
					{/each}
				</div>
			</div>
		{/if}

		<div class="space-y-2">
			<div class="flex items-center justify-between gap-4">
				<span>
					<span class="text-[0.8125rem] font-medium">Its own notification channels</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Off: the default channels and matching rules decide (Notifications).</span>
				</span>
				<Switch bind:checked={f.ownChannels} label="Its own channels" />
			</div>
			{#if f.ownChannels}
				<div class="flex flex-wrap gap-2">
					{#each channels as c (c.id)}
						<label class="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[0.8125rem] {f.channels.includes(c.id) ? 'border-primary bg-primary-soft' : 'border-border'}">
							<input type="checkbox" checked={f.channels.includes(c.id)} onchange={() => (f.channels = toggle(f.channels, c.id))} class="accent-[var(--color-primary)]" />
							{c.name}<span class="text-xs text-muted-foreground">{CHANNEL_LABEL[c.kind]}</span>
						</label>
					{:else}
						<p class="text-xs text-muted-foreground">No channels yet: add them under Notifications.</p>
					{/each}
				</div>
			{/if}
		</div>

		{#if tested}
			<p class="flex items-start gap-2 rounded-lg px-3 py-2 text-[0.8125rem] {tested.ok ? 'border border-success/30 bg-success/10 text-success' : tested.ok === false ? 'border border-danger/30 bg-danger/10 text-danger' : 'bg-muted text-muted-foreground'}">
				{#if tested.ok}<CircleCheck class="mt-0.5 size-4 shrink-0" />{:else}<CircleX class="mt-0.5 size-4 shrink-0" />{/if}
				<span>{tested.ok ? 'Up' : tested.ok === false ? 'Down' : 'No answer yet'}: {tested.message}{#if tested.latencyMs != null}{` · ${tested.latencyMs} ms`}{/if}</span>
			</p>
		{/if}
	</form>
	{#snippet footer()}
		{#if MANUAL.some((k) => k.kind === f.kind)}
			<button type="button" class="btn btn-secondary mr-auto" disabled={testing} onclick={test}>{#if testing}<LoaderCircle class="animate-spin" />{:else}<FlaskConical />{/if}Try it</button>
		{/if}
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="monitor-form" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{/if}{monitor ? 'Save' : 'Add monitor'}</button>
	{/snippet}
</Dialog>
