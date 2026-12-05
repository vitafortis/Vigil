<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { CircleAlert, CircleCheck, HeartPulse, LoaderCircle, Save, UserRound } from '@lucide/svelte';
	import SettingsTabs from '#lib/components/SettingsTabs.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { ago } from '#lib/client/format.ts';
	import { session, toast } from '#lib/client/state.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const admin = $derived(session.viewer?.role === 'admin');

	const toForm = (s: typeof data.settings) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])) as Record<keyof typeof s, string>;
	let f = $state(untrack(() => toForm(data.settings)));
	let saving = $state(false);

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		try {
			const r = await api.put<{ settings: typeof data.settings }>('/api/settings', f);
			f = toForm(r.settings);
			toast('success', 'Settings saved');
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	let name = $state(untrack(() => data.me?.name ?? ''));
	let email = $state(untrack(() => data.me?.email ?? ''));
	let currentPassword = $state('');
	let newPassword = $state('');
	let savingAccount = $state(false);

	async function saveAccount(e: SubmitEvent) {
		e.preventDefault();
		savingAccount = true;
		try {
			await api.put('/api/account', { name, email, currentPassword, newPassword });
			currentPassword = newPassword = '';
			toast('success', 'Account saved');
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		savingAccount = false;
	}
</script>

<svelte:head><title>Settings · Vigil</title></svelte:head>

{#snippet field(key: keyof typeof f, label: string, hint: string, suffix = '')}
	<div>
		<label class="label" for="s-{key}">{label}</label>
		<div class="relative">
			<input id="s-{key}" class="input {suffix ? 'pr-16' : ''}" inputmode="numeric" bind:value={f[key]} disabled={!admin} />
			{#if suffix}<span class="pointer-events-none absolute top-2 right-3 text-xs text-muted-foreground">{suffix}</span>{/if}
		</div>
		<p class="mt-1 text-xs text-muted-foreground">{hint}</p>
	</div>
{/snippet}

<div class="h-full overflow-y-auto">
	<SettingsTabs {admin} description="How Vigil checks, alerts and keeps history." />

	<div class="max-w-4xl space-y-6 px-4 pt-6 pb-12 sm:px-8">
		<form class="space-y-6" onsubmit={save}>
			<section class="card space-y-4 p-5">
				<h2 class="text-[0.9375rem] font-semibold tracking-tight">New monitors</h2>
				<div class="grid gap-4 sm:grid-cols-3">
					{@render field('intervalS', 'Check every', 'Monitors added by hand.', 'seconds')}
					{@render field('retries', 'Down after', 'Failed checks in a row. Fewer is faster, more is calmer.', 'fails')}
					{@render field('timeoutS', 'Timeout', 'How long a check waits for an answer.', 'seconds')}
				</div>
			</section>

			<section class="card space-y-4 p-5">
				<h2 class="text-[0.9375rem] font-semibold tracking-tight">Alerts</h2>
				<div class="grid gap-4 sm:grid-cols-2">
					{@render field('groupSeconds', 'Wait before sending', 'So a host and everything on it go out as one message. 0 sends at once.', 'seconds')}
					{@render field('reminderMin', 'Remind while down', 'Every this many minutes; 0 never. A monitor can set its own.', 'minutes')}
				</div>
				<div>
					<label class="label" for="s-pub">Public address</label>
					<input id="s-pub" class="input font-mono text-xs" placeholder={data.origin} bind:value={f.publicUrl} disabled={!admin} />
					<p class="mt-1 text-xs text-muted-foreground">Where people reach Vigil, for links in notifications and the single sign-on callback. Blank: notifications have no links.</p>
				</div>
			</section>

			<section class="card space-y-4 p-5">
				<div>
					<h2 class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><HeartPulse class="size-4 text-primary" />Heartbeat</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">
						Who watches Vigil? It calls this address regularly; a dead man's switch there (healthchecks.io, Uptime Kuma's push monitor, Cronitor, Better Stack) alerts you when the calls stop, because the NAS or Vigil is down.
					</p>
				</div>
				<div class="grid gap-4 sm:grid-cols-[1fr_12rem]">
					<div>
						<label class="label" for="s-hb">Heartbeat URL</label>
						<input id="s-hb" class="input font-mono text-xs" placeholder="https://hc-ping.com/your-uuid" bind:value={f.heartbeatUrl} disabled={!admin} />
					</div>
					{@render field('heartbeatSeconds', 'Every', '', 'seconds')}
				</div>
				{#if data.settings.heartbeatUrl}
					<p class="flex items-center gap-2 text-xs {data.heartbeat.ok === false ? 'text-danger' : 'text-muted-foreground'}">
						{#if data.heartbeat.ok}<CircleCheck class="size-3.5 text-success" />Last call {ago(data.heartbeat.at)}, answered.{:else if data.heartbeat.ok === false}<CircleAlert class="size-3.5" />Last call {ago(data.heartbeat.at)} failed: {data.heartbeat.message}{:else}Not called yet.{/if}
					</p>
				{/if}
			</section>

			<section class="card space-y-4 p-5">
				<h2 class="text-[0.9375rem] font-semibold tracking-tight">History</h2>
				<div class="grid gap-4 sm:grid-cols-2">
					{@render field('keepChecksDays', 'Keep every check', 'For the last-checks bars and charts up to a day.', 'days')}
					{@render field('keepHourlyDays', 'Keep hourly summaries', 'For uptime, longer charts and status pages (90 days).', 'days')}
				</div>
				<p class="text-xs text-muted-foreground">Times are in {data.tz} (the container's TZ).</p>
			</section>

			{#if admin}
				<div class="flex justify-end">
					<button class="btn btn-primary" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{:else}<Save />{/if}Save settings</button>
				</div>
			{/if}
		</form>

		{#if data.me}
			<form id="account" class="card space-y-4 p-5" onsubmit={saveAccount}>
				<h2 class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><UserRound class="size-4 text-primary" />Your account</h2>
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label class="label" for="a-name">Name</label>
						<input id="a-name" class="input" bind:value={name} />
					</div>
					<div>
						<label class="label" for="a-email">Email</label>
						<input id="a-email" class="input" type="email" bind:value={email} />
					</div>
					{#if data.me.hasPassword}
						<div>
							<label class="label" for="a-cur">Current password</label>
							<input id="a-cur" class="input" type="password" autocomplete="current-password" bind:value={currentPassword} />
						</div>
						<div>
							<label class="label" for="a-new">New password</label>
							<input id="a-new" class="input" type="password" autocomplete="new-password" bind:value={newPassword} />
						</div>
					{:else}
						<p class="text-xs text-muted-foreground sm:col-span-2">You sign in with {data.me.source === 'proxy' ? 'your reverse proxy' : 'single sign-on'}. An admin can give you a password too.</p>
					{/if}
				</div>
				<div class="flex justify-end">
					<button class="btn btn-secondary" disabled={savingAccount}>{#if savingAccount}<LoaderCircle class="animate-spin" />{/if}Save account</button>
				</div>
			</form>
		{/if}
	</div>
</div>
