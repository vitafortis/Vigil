<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { Bell, CircleCheck, CircleX, Hash, Info, Layers, LoaderCircle, Mail, MessageCircle, MessageSquare, Send, Smartphone, Users, Webhook } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import Switch from './Switch.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import { CHANNEL_LABEL } from '#lib/monitors.ts';
	import type { Channel, ChannelKind, ChannelSecrets } from '#lib/types.ts';

	let { open = $bindable(false), channel = null }: { open: boolean; channel?: Channel | null } = $props();

	/** The services, grouped the way people look for them. */
	const GROUPS: { label: string; kinds: ChannelKind[] }[] = [
		{ label: 'Chat', kinds: ['slack', 'discord', 'teams', 'telegram', 'matrix'] },
		{ label: 'Push', kinds: ['ntfy', 'gotify', 'pushover'] },
		{ label: 'Email and text', kinds: ['email', 'twilio'] },
		{ label: 'Anything else', kinds: ['webhook', 'apprise'] }
	];
	const ICON = { slack: Hash, discord: MessageCircle, teams: Users, telegram: Send, matrix: MessageSquare, ntfy: Bell, gotify: Bell, pushover: Bell, email: Mail, twilio: Smartphone, webhook: Webhook, apprise: Layers } as const;

	type Field = { key: string; label: string; placeholder?: string; secret?: keyof ChannelSecrets; type?: 'text' | 'textarea' | 'select'; options?: string[]; hint?: string; mono?: boolean; wide?: boolean; optional?: boolean };

	/** What each service needs. Secrets are stored encrypted and never sent back. */
	const FIELDS: Record<ChannelKind, { help: string; fields: Field[] }> = {
		slack: { help: 'Slack → Apps → Incoming Webhooks → Add to a channel, and copy its webhook URL.', fields: [{ key: 'webhook', secret: 'webhook', label: 'Webhook URL', placeholder: 'https://hooks.slack.com/services/…', mono: true, wide: true }] },
		discord: { help: 'Discord → channel settings → Integrations → Webhooks → New Webhook → Copy URL.', fields: [{ key: 'webhook', secret: 'webhook', label: 'Webhook URL', placeholder: 'https://discord.com/api/webhooks/…', mono: true, wide: true }] },
		teams: { help: 'Teams → the channel → Workflows → "Post to a channel when a webhook request is received", and copy its URL.', fields: [{ key: 'webhook', secret: 'webhook', label: 'Workflow URL', mono: true, wide: true }] },
		email: {
			help: 'Any SMTP server: Gmail or Fastmail with an app password, your provider, or a relay on your LAN.',
			fields: [
				{ key: 'host', label: 'SMTP server', placeholder: 'smtp.gmail.com', mono: true },
				{ key: 'security', label: 'Security', type: 'select', options: ['starttls', 'tls', 'none'] },
				{ key: 'port', label: 'Port', placeholder: '587' },
				{ key: 'username', label: 'Username', optional: true },
				{ key: 'password', secret: 'password', label: 'Password', optional: true },
				{ key: 'from', label: 'From', placeholder: 'Vigil <vigil@example.com>' },
				{ key: 'to', label: 'To', placeholder: 'you@example.com, oncall@example.com', type: 'textarea', wide: true, hint: 'One or more, separated by commas or lines. Email-to-SMS addresses (5551234567@vtext.com) work too.' }
			]
		},
		twilio: {
			help: 'Twilio Console → Account info: the Account SID and Auth Token, and a number (or Messaging Service SID) to send from. Texts are kept short.',
			fields: [
				{ key: 'accountSid', label: 'Account SID', placeholder: 'AC…', mono: true },
				{ key: 'token', secret: 'token', label: 'Auth token', mono: true },
				{ key: 'from', label: 'From', placeholder: '+15551234567 or MG…', mono: true },
				{ key: 'to', label: 'To', placeholder: '+15557654321', type: 'textarea', mono: true, hint: 'Phone numbers in international form, one per line.' }
			]
		},
		ntfy: {
			help: 'ntfy.sh or your own ntfy server. Subscribe to the topic in the ntfy app.',
			fields: [
				{ key: 'url', label: 'Server', placeholder: 'https://ntfy.sh', mono: true },
				{ key: 'topic', label: 'Topic', placeholder: 'vigil-alerts-7f3a', mono: true },
				{ key: 'token', secret: 'token', label: 'Access token or user:password', optional: true, mono: true },
				{ key: 'priority', label: 'Priority (1–5)', optional: true, placeholder: '4 when down' }
			]
		},
		gotify: {
			help: 'Gotify → Apps → Create application, and copy its token.',
			fields: [
				{ key: 'url', label: 'Server', placeholder: 'https://gotify.example.com', mono: true },
				{ key: 'token', secret: 'token', label: 'App token', mono: true },
				{ key: 'priority', label: 'Priority (0–10)', optional: true, placeholder: '8 when down' }
			]
		},
		telegram: {
			help: 'Make a bot with @BotFather for its token; send it a message, then find your chat ID with @userinfobot (groups start with -).',
			fields: [
				{ key: 'token', secret: 'token', label: 'Bot token', mono: true },
				{ key: 'chatId', label: 'Chat ID', placeholder: '123456789', mono: true }
			]
		},
		pushover: {
			help: 'pushover.net → your user key, and an application token (Create an Application).',
			fields: [
				{ key: 'userKey', secret: 'userKey', label: 'User key', mono: true },
				{ key: 'token', secret: 'token', label: 'App token', mono: true },
				{ key: 'priority', label: 'Priority (-2 to 1)', optional: true }
			]
		},
		matrix: {
			help: "A bot account's access token, and the room it's in (its ID, !abc:example.org).",
			fields: [
				{ key: 'url', label: 'Homeserver', placeholder: 'https://matrix.example.org', mono: true },
				{ key: 'room', label: 'Room ID', placeholder: '!abc123:example.org', mono: true },
				{ key: 'token', secret: 'token', label: 'Access token', mono: true }
			]
		},
		apprise: {
			help: 'An Apprise API server fans out to 100+ services. Give it notification URLs here, or the key of a configuration saved on it.',
			fields: [
				{ key: 'url', label: 'Apprise API', placeholder: 'http://apprise:8000', mono: true },
				{ key: 'appriseTag', label: 'Configuration key', optional: true, mono: true },
				{ key: 'webhook', secret: 'webhook', label: 'Notification URLs', optional: true, mono: true, wide: true, placeholder: 'tgram://…, mailto://…' }
			]
		},
		webhook: {
			help: 'A JSON POST to any URL (Home Assistant, n8n, your own script). Without a template it gets { title, level, text, alerts[] }.',
			fields: [
				{ key: 'url', label: 'URL', mono: true, wide: true, placeholder: 'https://ha.lan/api/webhook/vigil' },
				{ key: 'method', label: 'Method', type: 'select', options: ['POST', 'PUT'] },
				{ key: 'token', secret: 'token', label: 'Authorization', optional: true, mono: true, placeholder: 'Bearer … (or just the token)' },
				{ key: 'headers', label: 'Headers', type: 'textarea', optional: true, mono: true, wide: true, placeholder: 'X-Source: vigil' },
				{ key: 'template', label: 'Body template', type: 'textarea', optional: true, mono: true, wide: true, placeholder: '{"message": "{{title}}: {{message}}"}', hint: 'JSON with {{title}}, {{text}}, {{name}}, {{status}}, {{message}}, {{url}}, {{level}}.' }
			]
		}
	};

	let kind = $state<ChannelKind>('slack');
	let name = $state('');
	let values = $state<Record<string, string>>({});
	let enabled = $state(true);
	let isDefault = $state(true);
	let sendRecovery = $state(true);
	let saving = $state(false);
	let testing = $state(false);
	let tested = $state<{ ok: boolean; message: string } | null>(null);

	$effect(() => {
		if (open)
			untrack(() => {
				kind = channel?.kind ?? 'slack';
				name = channel?.name ?? '';
				enabled = channel?.enabled ?? true;
				isDefault = channel?.isDefault ?? true;
				sendRecovery = channel?.sendRecovery ?? true;
				const c = channel?.config ?? {};
				values = Object.fromEntries(
					Object.entries(c).map(([k, v]) => [k, Array.isArray(v) ? v.join('\n') : v && typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${a}: ${b}`).join('\n') : String(v ?? '')])
				);
				tested = null;
			});
	});

	const spec = $derived(FIELDS[kind]);

	function payload() {
		const config: Record<string, unknown> = {};
		const secrets: Record<string, string> = {};
		for (const f of spec.fields) {
			const v = values[f.key] ?? '';
			if (f.secret) secrets[f.secret] = v;
			else if (f.key === 'headers') config.headers = Object.fromEntries(v.split('\n').map((l) => l.split(/:(.*)/s).map((x) => x?.trim())).filter(([k]) => k).map(([k, x]) => [k, x ?? '']));
			else config[f.key] = v;
		}
		return { id: channel?.id, kind, name: name || CHANNEL_LABEL[kind], config, secrets, enabled, isDefault, sendRecovery };
	}

	async function test() {
		testing = true;
		tested = null;
		try {
			await api.post('/api/channels/test', payload());
			tested = { ok: true, message: 'Sent. Check that it arrived.' };
		} catch (err) {
			tested = { ok: false, message: errorMessage(err) };
		}
		testing = false;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		try {
			if (channel) await api.patch(`/api/channels/${channel.id}`, payload());
			else await api.post('/api/channels', payload());
			toast('success', channel ? 'Saved' : 'Channel added');
			open = false;
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}
</script>

{#snippet option(label: string, hint: string, checked: boolean, set: (v: boolean) => void)}
	<div class="flex items-start gap-3">
		<Switch {checked} onchange={set} {label} />
		<p class="-mt-px text-[0.8125rem]">{label}<span class="block text-xs text-muted-foreground">{hint}</span></p>
	</div>
{/snippet}

<Dialog bind:open title={channel ? `Edit ${channel.name}` : 'Add a notification channel'} width="max-w-2xl">
	<form id="channel-form" class="space-y-5" onsubmit={save}>
		{#if !channel}
			<fieldset>
				<legend class="label">Service</legend>
				<div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
					{#each GROUPS as g (g.label)}
						<div>
							<p class="mb-1 text-[0.6875rem] text-muted-foreground/80">{g.label}</p>
							<div class="flex flex-wrap gap-1">
								{#each g.kinds as k (k)}
									{@const Icon = ICON[k]}
									<button
										type="button"
										aria-pressed={kind === k}
										class="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[0.8125rem] transition-colors {kind === k ? 'bg-primary-soft text-foreground ring-1 ring-primary/50' : 'text-muted-foreground hover:bg-surface hover:text-foreground'}"
										onclick={() => ((kind = k), (values = {}), (tested = null))}><Icon class="size-3.5" />{CHANNEL_LABEL[k]}</button
									>
								{/each}
							</div>
						</div>
					{/each}
				</div>
			</fieldset>
		{/if}

		<div class="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
			<p class="flex gap-2 text-xs text-muted-foreground sm:col-span-2"><Info class="mt-px size-3.5 shrink-0 text-primary" />{spec.help}</p>
			<div class="sm:col-span-2">
				<label class="label" for="c-name">Name</label>
				<input id="c-name" class="input" placeholder={CHANNEL_LABEL[kind]} bind:value={name} />
			</div>
			{#each spec.fields as f (f.key)}
				{@const stored = !!f.secret && !!channel?.secrets.includes(f.secret)}
				<div class={f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}>
					<label class="label" for="c-{f.key}">{f.label}{#if f.optional}<span class="font-normal text-muted-foreground">{" · optional"}</span>{/if}</label>
					{#if f.type === 'select'}
						<select id="c-{f.key}" class="input" bind:value={values[f.key]}>
							{#each f.options ?? [] as o (o)}<option value={o}>{o === 'starttls' ? 'STARTTLS (587)' : o === 'tls' ? 'TLS (465)' : o === 'none' ? 'None (25, a LAN relay)' : o}</option>{/each}
						</select>
					{:else if f.type === 'textarea'}
						<textarea id="c-{f.key}" class="input min-h-20 py-2 {f.mono ? 'font-mono text-xs' : ''}" placeholder={f.placeholder} bind:value={values[f.key]}></textarea>
					{:else}
						<input
							id="c-{f.key}"
							class="input {f.mono ? 'font-mono text-xs' : ''}"
							type={f.secret ? 'password' : 'text'}
							autocomplete="off"
							placeholder={stored ? '•••••••• stored; type to replace' : f.placeholder}
							required={!f.optional && !stored && f.key !== 'port'}
							bind:value={values[f.key]}
						/>
					{/if}
					{#if f.hint}<p class="mt-1 text-xs text-muted-foreground">{f.hint}</p>{/if}
				</div>
			{/each}
		</div>

		<div class="space-y-3 border-t border-border pt-5">
			{@render option('Default channel', 'Gets every alert. Off: only what rules or monitors send it.', isDefault, (v) => (isDefault = v))}
			{@render option('Recoveries', 'Also say when something is back up.', sendRecovery, (v) => (sendRecovery = v))}
			{#if channel}{@render option('On', 'Off: sends nothing until it is turned back on.', enabled, (v) => (enabled = v))}{/if}
		</div>

		{#if tested}
			<p class="flex items-start gap-2 rounded-lg px-3 py-2 text-[0.8125rem] {tested.ok ? 'border border-success/30 bg-success/10 text-success' : 'border border-danger/30 bg-danger/10 text-danger'}">
				{#if tested.ok}<CircleCheck class="mt-0.5 size-4 shrink-0" />{:else}<CircleX class="mt-0.5 size-4 shrink-0" />{/if}<span class="break-words">{tested.message}</span>
			</p>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-secondary mr-auto" disabled={testing} onclick={test}>{#if testing}<LoaderCircle class="animate-spin" />{:else}<Send />{/if}Send a test</button>
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="channel-form" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{/if}{channel ? 'Save' : 'Add channel'}</button>
	{/snippet}
</Dialog>
