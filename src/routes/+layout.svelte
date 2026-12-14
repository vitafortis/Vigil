<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { Activity, BellRing, CalendarClock, History, LayoutTemplate, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Plug, Plus, Settings, Sun, X } from '@lucide/svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Toaster from '#lib/components/Toaster.svelte';
	import ConfirmHost from '#lib/components/ConfirmHost.svelte';
	import CommandPalette from '#lib/components/CommandPalette.svelte';
	import { api } from '#lib/client/api.ts';
	import { session, setTheme, theme } from '#lib/client/state.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	$effect.pre(() => {
		session.viewer = data.viewer;
	});

	$effect(() => {
		theme.value = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
	});

	// Sign-in, setup and public status pages stand alone.
	const bare = $derived(['/login', '/setup'].includes(page.url.pathname) || page.url.pathname.startsWith('/status/') || !data.viewer);

	let collapsed = $state(false);
	let drawer = $state(false);

	$effect(() => {
		void page.url.pathname;
		drawer = false;
	});

	// Live: the pages that show status refresh every few seconds while the tab is visible.
	const live = $derived(page.url.pathname === '/' || page.url.pathname.startsWith('/m/') || page.url.pathname.startsWith('/connections'));
	$effect(() => {
		if (!live || bare) return;
		const t = setInterval(() => document.visibilityState === 'visible' && invalidateAll(), data.sources.some((s) => s.syncing) ? 2500 : 8000);
		return () => clearInterval(t);
	});

	// The tab says when something's down, so a background tab still tells you.
	const title = $derived(data.counts.down ? `(${data.counts.down} down) Vigil` : 'Vigil');

	// The daily pages up top; the log and settings out of the way at the bottom.
	const nav = $derived([
		{ href: '/', label: 'Monitors', icon: Activity, count: data.counts.down },
		{ href: '/connections', label: 'Connections', icon: Plug, count: 0 },
		{ href: '/notifications', label: 'Notifications', icon: BellRing, count: 0 },
		{ href: '/maintenance', label: 'Maintenance', icon: CalendarClock, count: 0 },
		{ href: '/status-pages', label: 'Status pages', icon: LayoutTemplate, count: 0 }
	]);
	const lower = [
		{ href: '/activity', label: 'Activity', icon: History, count: 0 },
		{ href: '/settings', label: 'Settings', icon: Settings, count: 0 }
	];
	const isActive = (href: string) => (href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/m/') : page.url.pathname.startsWith(href));

	async function logout() {
		const r = await api.post<{ redirect: string | null }>('/api/auth/logout');
		if (r.redirect) location.href = r.redirect;
		else goto('/login');
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
			e.preventDefault();
			collapsed = !collapsed;
		}
	}
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<svelte:window {onkeydown} />

{#snippet link(item: { href: string; label: string; icon: typeof Activity; count: number }, compact: boolean)}
	<a
		href={item.href}
		title={compact ? item.label : undefined}
		aria-current={isActive(item.href) ? 'page' : undefined}
		class="relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[0.8125rem] transition-colors {isActive(item.href) ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'} {compact ? 'justify-center' : ''}"
	>
		<item.icon class="size-4 shrink-0 {isActive(item.href) ? 'text-primary' : ''}" />
		{#if !compact}<span class="flex-1 truncate">{item.label}</span>{/if}
		{#if item.count}
			{#if compact}<span class="pip pip-danger absolute top-1 right-1 size-2"></span>{:else}<span class="text-xs font-medium text-danger tabular-nums">{item.count}</span>{/if}
		{/if}
	</a>
{/snippet}

{#snippet sidebar(compact: boolean)}
	<div class="flex h-14 shrink-0 items-center gap-2.5 {compact ? 'justify-center' : 'px-4'}">
		<a href="/" class="flex min-w-0 items-center gap-2.5" title="Vigil v{data.version}">
			<Logo size={24} />
			{#if !compact}<span class="text-[0.9375rem] font-semibold tracking-tight">Vigil</span>{/if}
		</a>
		{#if drawer}
			<button class="btn btn-ghost btn-icon btn-sm ml-auto" aria-label="Close menu" onclick={() => (drawer = false)}><X /></button>
		{:else if !compact}
			<button class="btn btn-ghost btn-icon btn-sm ml-auto text-muted-foreground max-md:hidden" title="Collapse sidebar (⌘B)" onclick={() => (collapsed = true)}><PanelLeftClose /></button>
		{/if}
	</div>

	<nav class="space-y-px px-2">
		{#each nav as item (item.href)}{@render link(item, compact)}{/each}
	</nav>

	<div class="mt-6 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
		{#if !compact && (data.sources.length || data.viewer?.role === 'admin')}
			<div class="flex h-6 items-center justify-between px-2.5 text-xs text-muted-foreground/80">
				<span>Connections</span>
				{#if data.viewer?.role === 'admin'}
					<a href="/connections?add" class="-mr-1 grid size-5 place-items-center rounded hover:bg-accent hover:text-foreground" title="Connect Pangolin or Arcane" aria-label="Add a connection"><Plus class="size-3.5" /></a>
				{/if}
			</div>
		{/if}
		<div class="space-y-px">
			{#each data.sources as s (s.id)}
				{@const tone = s.syncing ? 'pip-primary animate-pulse' : s.status === 'error' || s.counts.down ? 'pip-danger' : s.status === 'ok' ? 'pip-success' : ''}
				{@const gear = !compact && data.viewer?.role === 'admin'}
				<div class="group relative">
				<a
					href="/?source={s.id}"
					title={compact ? s.name : s.status === 'error' ? `Can't reach ${s.name}` : `${s.counts.monitors} watched${s.counts.waiting ? `, ${s.counts.waiting} new` : ''}`}
					class="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground {compact ? 'justify-center' : ''}"
				>
					<span class="grid size-4 shrink-0 place-items-center"><span class="pip size-2 {tone}"></span></span>
					{#if !compact}
						<span class="flex-1 truncate">{s.name}</span>
						{#if s.status === 'error'}<span class="{gear ? 'group-hover:invisible group-has-focus-visible:invisible' : ''} text-xs text-danger">offline</span>
						{:else if s.counts.down}<span class="{gear ? 'group-hover:invisible group-has-focus-visible:invisible' : ''} text-xs font-medium text-danger tabular-nums">{s.counts.down} down</span>
						{:else if s.counts.waiting}<span class="{gear ? 'group-hover:invisible group-has-focus-visible:invisible' : ''} text-xs text-primary tabular-nums">{s.counts.waiting} new</span>{/if}
					{/if}
				</a>
				{#if gear}
					<a href="/connections?edit={s.id}" class="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100" title="{s.name} settings" aria-label="{s.name} settings"><Settings class="size-3.5" /></a>
				{/if}
				</div>
			{:else}
				{#if !compact && data.viewer?.role === 'admin'}
					<a href="/connections?add" class="mx-2.5 mt-1 block text-xs text-muted-foreground hover:text-foreground">Connect Pangolin or Arcane to find what to watch. <span class="text-primary">Add one →</span></a>
				{/if}
			{/each}
		</div>
	</div>

	<nav class="space-y-px px-2 pb-2">
		{#each lower as item (item.href)}{@render link(item, compact)}{/each}
	</nav>
	<div class="flex shrink-0 items-center gap-1 border-t border-border p-2 {compact ? 'flex-col' : ''}">
		{#if data.viewer && data.auth === 'authenticated'}
			<a href="/settings#account" title={data.viewer.email} class="flex min-w-0 items-center gap-2 rounded-md p-1 hover:bg-accent/60 {compact ? '' : 'flex-1 pr-2'}">
				<span class="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-[0.6875rem] font-semibold text-primary uppercase">{(data.viewer.name ?? data.viewer.email).slice(0, 1)}</span>
				{#if !compact}<span class="truncate text-xs">{data.viewer.name ?? data.viewer.email}</span>{/if}
			</a>
		{:else if !compact}
			<span class="flex-1"></span>
		{/if}
		{#if compact}
			<button class="btn btn-ghost btn-icon btn-sm text-muted-foreground max-md:hidden" title="Expand sidebar (⌘B)" onclick={() => (collapsed = false)}><PanelLeftOpen /></button>
		{/if}
		<button class="btn btn-ghost btn-icon btn-sm text-muted-foreground" title="Toggle theme" onclick={() => setTheme(theme.value === 'dark' ? 'light' : 'dark')}>
			{#if theme.value === 'dark'}<Sun />{:else}<Moon />{/if}
		</button>
		{#if data.auth === 'authenticated'}
			<button class="btn btn-ghost btn-icon btn-sm text-muted-foreground" title="Sign out" onclick={logout}><LogOut /></button>
		{/if}
	</div>
{/snippet}

{#if bare}
	{@render children()}
{:else}
	<div class="flex h-dvh overflow-hidden">
		<aside class="flex shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 max-md:hidden {collapsed ? 'w-14' : 'w-60'}">
			{@render sidebar(collapsed)}
		</aside>

		{#if drawer}
			<button class="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm md:hidden" aria-label="Close menu" onclick={() => (drawer = false)}></button>
			<aside class="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-border bg-surface shadow-surface-lg md:hidden">
				{@render sidebar(false)}
			</aside>
		{/if}

		<div class="flex min-w-0 flex-1 flex-col">
			<header class="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 md:hidden">
				<button class="btn btn-ghost btn-icon btn-sm" aria-label="Menu" onclick={() => (drawer = true)}><Menu /></button>
				<a href="/" class="flex items-center gap-2"><Logo size={22} /><span class="text-sm font-semibold tracking-tight">Vigil</span></a>
				{#if data.counts.down}<a href="/?status=down" class="badge badge-danger ml-auto">{data.counts.down} down</a>{/if}
			</header>
			<main class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
				{@render children()}
			</main>
		</div>
	</div>
	<!-- ⌘K / Ctrl+K: jump to a monitor or page. -->
	<CommandPalette />
{/if}

<Toaster />
<ConfirmHost />
