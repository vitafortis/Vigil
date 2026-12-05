<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { CircleAlert, CircleCheck, Copy, KeyRound, LoaderCircle, Network, Plus, Save, ShieldCheck, Trash2, Users } from '@lucide/svelte';
	import SettingsTabs from '#lib/components/SettingsTabs.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { writeClipboard } from '#lib/client/clipboard.ts';
	import { ago } from '#lib/client/format.ts';
	import { confirmAction, toast } from '#lib/client/state.svelte.ts';
	import { ROLE_LABEL } from '#lib/access.ts';
	import type { AuthSettings, User, UserRole } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Lists are edited as text, one entry per line.
	type Form = Omit<AuthSettings, 'proxy' | 'access'> & {
		proxy: Omit<AuthSettings['proxy'], 'trustedProxies'> & { trustedProxies: string };
		access: Record<keyof AuthSettings['access'], string>;
	};
	const toForm = (s: AuthSettings): Form => ({
		...s,
		oidc: { ...s.oidc },
		proxy: { ...s.proxy, trustedProxies: s.proxy.trustedProxies.join('\n') },
		access: {
			allowedEmails: s.access.allowedEmails.join('\n'),
			allowedGroups: s.access.allowedGroups.join('\n'),
			adminEmails: s.access.adminEmails.join('\n'),
			adminGroups: s.access.adminGroups.join('\n'),
			memberEmails: s.access.memberEmails.join('\n'),
			memberGroups: s.access.memberGroups.join('\n'),
			defaultRole: s.access.defaultRole
		}
	});

	let form = $state<Form>(untrack(() => toForm(data.auth)));
	let clientSecret = $state('');
	let removeSecret = $state(false);
	let saving = $state(false);
	let testing = $state(false);
	let tested = $state<string | null>(null);

	const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
	const openAccess = $derived(!lines(form.access.allowedEmails).length && !lines(form.access.allowedGroups).length);
	const ssoOn = $derived(form.oidc.enabled || form.proxy.enabled);

	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!form.required) {
			const ok = await confirmAction({
				title: 'Turn sign-in off?',
				body: 'Anyone who can reach Vigil uses it as the admin, and sees your API keys\' reach and notification channels. Only do this behind a reverse proxy that already signs people in.',
				confirmLabel: 'Turn it off',
				danger: true
			});
			if (!ok) return;
		}
		saving = true;
		try {
			const payload = {
				...form,
				proxy: { ...form.proxy, trustedProxies: lines(form.proxy.trustedProxies) },
				access: { ...Object.fromEntries(Object.entries(form.access).map(([k, v]) => [k, lines(v)])), defaultRole: form.access.defaultRole },
				clientSecret: removeSecret ? null : clientSecret || undefined
			};
			const r = await api.put<{ settings: AuthSettings }>('/api/sign-in', payload);
			form = toForm(r.settings);
			clientSecret = '';
			removeSecret = false;
			toast('success', 'Sign-in settings saved');
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	async function testIssuer() {
		testing = true;
		tested = null;
		try {
			const r = await api.post<{ issuer: string }>('/api/sign-in/test', { issuer: form.oidc.issuer });
			tested = r.issuer;
		} catch (err) {
			toast('error', 'Not an OpenID Connect issuer', errorMessage(err));
		}
		testing = false;
	}

	/** One change to someone's access (see PATCH /api/users/[id]). */
	async function access(u: { id: string }, change: Record<string, unknown>, done?: string) {
		try {
			await api.patch(`/api/users/${u.id}`, change);
			if (done) toast('success', done);
		} catch (err) {
			toast('error', "Couldn't change their access", errorMessage(err));
		}
		await invalidateAll();
	}

	const setRole = (u: User, role: UserRole) =>
		access(u, { role }, u.source === 'local' ? undefined : `${u.name ?? u.email} is ${ROLE_LABEL[role].toLowerCase()} until you change it: sign-in rules no longer do`);

	async function removeUser(u: User) {
		const ok = await confirmAction({
			title: `Remove ${u.email}?`,
			body: u.source === 'local' ? 'They can no longer sign in with a password.' : 'They are signed out. If single sign-on still lets them in, they come back as a new member on their next sign-in.',
			confirmLabel: 'Remove',
			danger: true
		});
		if (!ok) return;
		try {
			await api.del(`/api/users/${u.id}`);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't remove them", errorMessage(err));
		}
	}

	// ── Someone's email and sign-in methods ──
	let methodsOf = $state<User | null>(null);
	let methodsOpen = $state(false);
	let mEmail = $state('');
	let mPassword = $state('');
	let mError = $state('');
	function openMethods(u: User) {
		methodsOf = u;
		mEmail = u.email;
		mPassword = '';
		mError = '';
		methodsOpen = true;
	}
	let adding = $state(false);
	let nEmail = $state('');
	let nName = $state('');
	let nPassword = $state('');
	let nRole = $state<UserRole>('member');
	async function addUser(e: SubmitEvent) {
		e.preventDefault();
		try {
			await api.post('/api/users', { email: nEmail, name: nName, password: nPassword, role: nRole });
			toast('success', `${nEmail} can sign in now`);
			adding = false;
			nEmail = nName = nPassword = '';
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't add them", errorMessage(err));
		}
	}

	async function methods(change: Record<string, unknown>, done: string) {
		if (!methodsOf) return;
		mError = '';
		try {
			methodsOf = await api.patch<User>(`/api/users/${methodsOf.id}`, change);
			mPassword = '';
			toast('success', done);
			await invalidateAll();
		} catch (err) {
			mError = errorMessage(err);
		}
	}

	const PROVIDERS = [
		{ name: 'Authentik', issuer: 'https://auth.example.com/application/o/vigil/' },
		{ name: 'Authelia', issuer: 'https://auth.example.com' },
		{ name: 'Keycloak', issuer: 'https://kc.example.com/realms/home' },
		{ name: 'Pocket ID', issuer: 'https://id.example.com' }
	];
</script>

<svelte:head><title>Sign-in · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<SettingsTabs admin description="Who can sign in to Vigil, and how." />

	<form class="max-w-4xl space-y-6 px-4 pt-6 pb-12 sm:px-8" onsubmit={save}>
		{#if data.envDisabled}
			<div class="card flex items-start gap-3 border-warning/40 p-4 text-[0.8125rem]">
				<CircleAlert class="mt-0.5 size-4 shrink-0 text-warning" />
				<p><code class="font-mono text-xs">VIGIL_AUTH=disabled</code> is set on the container, so sign-in is off whatever you choose here. Remove it to use these settings.</p>
			</div>
		{/if}

		<section class="card divide-y divide-border">
			<div class="flex items-center justify-between gap-4 p-5">
				<span>
					<span class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><ShieldCheck class="size-4 text-primary" />Require sign-in</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Off: anyone who can reach Vigil uses it as the admin. Only for a reverse proxy that already signs people in.</span>
				</span>
				<Switch bind:checked={form.required} label="Require sign-in" />
			</div>
			{#if !form.required}
				<p class="flex items-start gap-2 bg-warning/10 px-5 py-3 text-xs text-warning">
					<CircleAlert class="mt-px size-3.5 shrink-0" />Whoever opens Vigil can change what's watched and where alerts go.
				</p>
			{/if}
			<div class="flex items-center justify-between gap-4 p-5 {form.required ? '' : 'opacity-50'}">
				<span>
					<span class="flex items-center gap-2 text-[0.8125rem] font-medium"><KeyRound class="size-4 text-muted-foreground" />Password sign-in</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">
						The email and password form on the sign-in page. Off, with single sign-on on: everyone signs in through SSO, and only admins with a password can sign in at
						<code class="font-mono">/login?local</code>, for when single sign-on is down. Everyone else's passwords stop working.
					</span>
				</span>
				<Switch bind:checked={form.passwordForm} disabled={!form.required} label="Password sign-in" />
			</div>
		</section>

		<section class="card space-y-4 p-5 {form.required ? '' : 'opacity-60'}">
			<div class="flex items-center justify-between gap-4">
				<span>
					<span class="text-[0.9375rem] font-semibold tracking-tight">Single sign-on (OpenID Connect)</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">A <b class="font-medium text-foreground">Sign in with…</b> button for Authentik, Authelia, Keycloak, Pocket ID, Zitadel, Google, Entra ID…</span>
				</span>
				<Switch bind:checked={form.oidc.enabled} label="Single sign-on" />
			</div>
			{#if form.oidc.enabled}
				<div class="rounded-lg border border-border bg-surface p-3 text-xs">
					<p class="text-muted-foreground">Register Vigil with your provider as a confidential web app with this redirect URI:</p>
					<button type="button" class="mt-1.5 flex max-w-full items-center gap-1.5 font-mono text-[0.75rem] text-foreground hover:text-primary" onclick={() => writeClipboard(data.callbackUrl).then((ok) => ok && toast('success', 'Copied the redirect URI'))}>
						<Copy class="size-3.5 shrink-0" /><span class="truncate">{data.callbackUrl}</span>
					</button>
					{#if !data.publicUrlSet}
						<p class="mt-1.5 text-muted-foreground">Built from the address you're using now. If people open Vigil elsewhere, set <a class="text-primary hover:underline" href="/settings">Settings → Public address</a> first.</p>
					{/if}
				</div>
				<div class="grid gap-4 sm:grid-cols-2">
					<div class="sm:col-span-2">
						<label class="label" for="iss">Issuer URL</label>
						<div class="flex gap-2">
							<input id="iss" class="input font-mono text-xs" placeholder="https://auth.example.com/application/o/vigil/" bind:value={form.oidc.issuer} oninput={() => (tested = null)} />
							<button type="button" class="btn btn-secondary shrink-0" disabled={!form.oidc.issuer || testing} onclick={testIssuer}>
								{#if testing}<LoaderCircle class="animate-spin" />{:else if tested}<CircleCheck class="text-success" />{/if}Test
							</button>
						</div>
						<p class="mt-1.5 text-xs text-muted-foreground">
							{#if tested}Found <span class="font-mono">{tested}</span>.{:else}For example: {#each PROVIDERS as p, i (p.name)}{i ? ', ' : ''}<span class="font-medium text-foreground/80">{p.name}</span> <span class="font-mono">{p.issuer}</span>{/each}.{/if}
						</p>
					</div>
					<div>
						<label class="label" for="cid">Client ID</label>
						<input id="cid" class="input font-mono text-xs" autocomplete="off" bind:value={form.oidc.clientId} />
					</div>
					<div>
						<label class="label flex items-center justify-between" for="csec">
							<span>Client secret</span>
							{#if form.oidc.hasSecret}
								<button type="button" class="text-[0.6875rem] {removeSecret ? 'text-danger' : 'text-muted-foreground hover:text-danger'}" onclick={() => (removeSecret = !removeSecret)}>{removeSecret ? 'Will be removed' : 'Remove'}</button>
							{/if}
						</label>
						<input
							id="csec"
							class="input font-mono text-xs"
							type="password"
							autocomplete="off"
							placeholder={form.oidc.hasSecret ? '•••••••• stored; type to replace' : 'Empty for a public client (PKCE only)'}
							bind:value={clientSecret}
							disabled={removeSecret}
						/>
					</div>
					<div>
						<label class="label" for="lbl">Button label</label>
						<input id="lbl" class="input" placeholder="SSO" bind:value={form.oidc.label} />
						<p class="mt-1 text-xs text-muted-foreground">Shown as “Sign in with {form.oidc.label || 'SSO'}”.</p>
					</div>
					<div>
						<label class="label" for="scp">Scopes</label>
						<input id="scp" class="input font-mono text-xs" bind:value={form.oidc.scopes} />
					</div>
					<div>
						<label class="label" for="gcl">Groups claim</label>
						<input id="gcl" class="input font-mono text-xs" placeholder="groups" bind:value={form.oidc.groupsClaim} />
						<p class="mt-1 text-xs text-muted-foreground">For group rules below. Dotted paths work, e.g. <code class="font-mono">realm_access.roles</code>.</p>
					</div>
				</div>
			{/if}
		</section>

		<section class="card space-y-4 p-5 {form.required ? '' : 'opacity-60'}">
			<div class="flex items-center justify-between gap-4">
				<span>
					<span class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><Network class="size-4 text-primary" />Reverse proxy sign-in</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Forward auth: your proxy (Authelia, Authentik, oauth2-proxy, Tailscale…) signs people in and passes who they are in headers.</span>
				</span>
				<Switch bind:checked={form.proxy.enabled} label="Reverse proxy sign-in" />
			</div>
			{#if form.proxy.enabled}
				<div class="grid gap-4 sm:grid-cols-3">
					<div>
						<label class="label" for="eh">Email header</label>
						<input id="eh" class="input font-mono text-xs" placeholder="Remote-Email" bind:value={form.proxy.emailHeader} />
					</div>
					<div>
						<label class="label" for="nh">Name header</label>
						<input id="nh" class="input font-mono text-xs" placeholder="Remote-Name" bind:value={form.proxy.nameHeader} />
					</div>
					<div>
						<label class="label" for="gh">Groups header</label>
						<input id="gh" class="input font-mono text-xs" placeholder="Remote-Groups" bind:value={form.proxy.groupsHeader} />
					</div>
					<div class="sm:col-span-2">
						<label class="label" for="tp">Trusted proxies</label>
						<textarea id="tp" class="input min-h-24 py-2 font-mono text-xs" bind:value={form.proxy.trustedProxies}></textarea>
						<p class="mt-1 text-xs text-muted-foreground">
							Addresses or CIDR ranges, one per line. The headers are ignored from anywhere else.
							{#if data.clientAddress}This page came through <button type="button" class="font-mono text-foreground hover:text-primary" onclick={() => writeClipboard(data.clientAddress!)}>{data.clientAddress}</button>.{/if}
						</p>
					</div>
					<div>
						<label class="label" for="lo">Logout URL <span class="font-normal text-muted-foreground">· optional</span></label>
						<input id="lo" class="input font-mono text-xs" placeholder="https://auth.example.com/logout" bind:value={form.proxy.logoutUrl} />
						<p class="mt-1 text-xs text-muted-foreground">Sign out goes here, so the proxy doesn't sign you straight back in.</p>
					</div>
				</div>
				<p class="flex items-start gap-2 rounded-lg bg-surface px-3 py-2 text-xs text-muted-foreground">
					<CircleAlert class="mt-px size-3.5 shrink-0" />Make sure the proxy strips these headers from incoming requests, and that Vigil's port is only reachable through the proxy.
				</p>
			{/if}
		</section>

		{#if ssoOn}
			<section class="card space-y-4 p-5">
				<div>
					<span class="text-[0.9375rem] font-semibold tracking-tight">Who can sign in with SSO, and their role</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Emails (<code class="font-mono">sam@example.com</code>), domains (<code class="font-mono">@example.com</code>) or <code class="font-mono">*</code>; groups by name. One per line. An SSO user's role follows these rules at every sign-in: admin, then member, else the default.</span>
				</div>
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label class="label" for="ae">Allowed emails</label>
						<textarea id="ae" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.allowedEmails}></textarea>
					</div>
					<div>
						<label class="label" for="ag">Allowed groups</label>
						<textarea id="ag" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.allowedGroups}></textarea>
					</div>
					<div>
						<label class="label" for="de">Admin emails</label>
						<textarea id="de" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.adminEmails}></textarea>
					</div>
					<div>
						<label class="label" for="dg">Admin groups</label>
						<textarea id="dg" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.adminGroups}></textarea>
					</div>
					<div>
						<label class="label" for="me">Member emails</label>
						<textarea id="me" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.memberEmails}></textarea>
					</div>
					<div>
						<label class="label" for="mg">Member groups</label>
						<textarea id="mg" class="input min-h-20 py-2 font-mono text-xs" bind:value={form.access.memberGroups}></textarea>
					</div>
					<div class="sm:col-span-2">
						<label class="label" for="dr">Everyone else who's allowed in</label>
						<select id="dr" class="input w-auto" bind:value={form.access.defaultRole}>
							<option value="member">Member: monitors, maintenance and status pages</option>
							<option value="viewer">Viewer: sees everything, changes nothing</option>
						</select>
					</div>
				</div>
				<p class="text-xs {openAccess ? 'text-warning' : 'text-muted-foreground'}">
					{#if openAccess}With no allowed emails or groups, everyone your provider lets through can sign in.{:else}Admins can always sign in.{/if}
					Viewers see everything and change nothing; members add and change monitors, maintenance and status pages; admins also manage connections, notifications, people and settings.
				</p>
			</section>
		{/if}

		<div class="flex justify-end">
			<button class="btn btn-primary" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{:else}<Save />{/if}Save sign-in settings</button>
		</div>

		<section>
			<div class="mb-3 flex items-center justify-between gap-3">
				<h2 class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><Users class="size-4 text-primary" />People</h2>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => (adding = true)}><Plus />Add someone</button>
			</div>
			<div class="card divide-y divide-border">
				{#each data.users as u (u.id)}
					<div class="flex flex-wrap items-center gap-3 px-4 py-3">
						<span class="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary uppercase">{(u.name ?? u.email).slice(0, 1)}</span>
						<div class="min-w-0 flex-1 basis-52">
							<p class="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium">
								{u.name ?? u.email}{#if u.id === data.me}<span class="badge">You</span>{/if}
								{#if u.hasPassword}<span class="badge" title="Signs in with a password">Password</span>{/if}
								{#if u.source === 'oidc'}<span class="badge" title="Signs in with single sign-on">SSO</span>{:else if u.source === 'proxy'}<span class="badge">Reverse proxy</span>{/if}
							</p>
							<p class="truncate text-xs text-muted-foreground">{[u.name ? u.email : null, u.lastLoginAt ? `signed in ${ago(u.lastLoginAt)}` : 'never signed in'].filter(Boolean).join(' · ')}</p>
							<!-- Why they have the role they have: by hand, or which sign-in rule. -->
							<p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
								{#if u.source === 'local'}
									<span>Role set here</span>
								{:else if u.rolePinned}
									<span class="text-foreground">Set by hand</span>{#if u.roleRule}<span>(sign-in rules say {u.roleRule})</span>{/if}
									<button type="button" class="font-medium text-primary hover:underline" onclick={() => access(u, { followRules: true }, 'Back to the sign-in rules')}>Follow the rules</button>
								{:else}
									<span>From sign-in rules: {u.roleRule ?? 'at their next sign-in'}</span>
								{/if}
							</p>
						</div>
						<div class="ml-auto flex items-center gap-1">
							<select class="input h-8 w-auto text-xs" value={u.role} onchange={(e) => setRole(u, e.currentTarget.value as UserRole)} aria-label="Role">
								<option value="admin">Admin</option>
								<option value="member">Member</option>
								<option value="viewer">Viewer</option>
							</select>
							<button type="button" class="btn btn-ghost btn-icon btn-sm" title="Email and sign-in methods" onclick={() => openMethods(u)}><KeyRound /></button>
							<button type="button" class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" disabled={u.id === data.me} onclick={() => removeUser(u)}><Trash2 /></button>
						</div>
					</div>
				{/each}
			</div>
			<p class="mt-2 text-xs text-muted-foreground">SSO users appear here the first time they sign in, with the role the sign-in rules give them; a role you set here stays until you choose “Follow the rules”.</p>
		</section>
	</form>
</div>

<Dialog bind:open={methodsOpen} title={methodsOf ? `${methodsOf.name ?? methodsOf.email}: sign-in` : ''} description="Their email, and a password to sign in with." width="max-w-lg">
	{#if methodsOf}
		{@const m = methodsOf}
		<div class="space-y-5 text-[0.8125rem]">
			<form class="space-y-1.5" onsubmit={(e) => (e.preventDefault(), methods({ email: mEmail }, 'Saved the email'))}>
				<label class="label" for="m-email">Email</label>
				<div class="flex gap-2">
					<input id="m-email" class="input" type="email" bind:value={mEmail} />
					<button class="btn btn-secondary shrink-0" disabled={mEmail.trim() === m.email}>Save</button>
				</div>
			</form>

			<div class="space-y-1.5">
				<p class="flex items-center justify-between gap-3"><span class="font-medium">Password</span><span class="badge {m.hasPassword ? 'badge-success' : ''}">{m.hasPassword ? 'Set' : 'None'}</span></p>
				<form class="flex gap-2" onsubmit={(e) => (e.preventDefault(), methods({ password: mPassword }, m.hasPassword ? 'Set a new password: they were signed out' : 'They can sign in with a password too'))}>
					<input class="input" type="password" autocomplete="new-password" placeholder={m.hasPassword ? 'A new password (8+ characters)' : 'Give them a password (8+ characters)'} bind:value={mPassword} aria-label="Password" />
					<button class="btn btn-secondary shrink-0" disabled={mPassword.length < 8}>Set</button>
				</form>
			</div>

			{#if mError}<p class="rounded-lg bg-danger/10 px-3 py-2 text-danger">{mError}</p>{/if}
		</div>
	{/if}
	{#snippet footer()}<button class="btn btn-ghost" onclick={() => (methodsOpen = false)}>Done</button>{/snippet}
</Dialog>

<Dialog bind:open={adding} title="Add someone" description="They sign in with this email and password. People who sign in with single sign-on appear on their own." width="max-w-md">
	<form id="add-user" class="space-y-4" onsubmit={addUser}>
		<div><label class="label" for="n-email">Email</label><input id="n-email" class="input" type="email" required bind:value={nEmail} /></div>
		<div><label class="label" for="n-name">Name <span class="font-normal text-muted-foreground">· optional</span></label><input id="n-name" class="input" bind:value={nName} /></div>
		<div><label class="label" for="n-pw">Password</label><input id="n-pw" class="input" type="password" autocomplete="new-password" minlength="8" required bind:value={nPassword} /></div>
		<div>
			<label class="label" for="n-role">Role</label>
			<select id="n-role" class="input" bind:value={nRole}>
				<option value="admin">Admin: everything</option>
				<option value="member">Member: monitors, maintenance and status pages</option>
				<option value="viewer">Viewer: sees everything, changes nothing</option>
			</select>
		</div>
	</form>
	{#snippet footer()}
		<button class="btn btn-ghost" onclick={() => (adding = false)}>Cancel</button>
		<button class="btn btn-primary" form="add-user">Add</button>
	{/snippet}
</Dialog>
