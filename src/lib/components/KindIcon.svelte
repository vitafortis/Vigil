<script lang="ts">
	import { Box, Boxes, Cable, Globe, Network, Plug, Radar, Server, Waypoints, Workflow } from '@lucide/svelte';
	import type { MonitorKind } from '#lib/types.ts';
	import { KIND_LABEL } from '#lib/monitors.ts';

	let { kind, class: cls = 'size-4' }: { kind: MonitorKind; class?: string } = $props();
	const icons = {
		http: Globe,
		tcp: Cable,
		ping: Radar,
		dns: Waypoints,
		connection: Plug,
		'pangolin-resource': Workflow,
		'pangolin-site': Network,
		'arcane-environment': Server,
		'arcane-container': Box,
		'arcane-project': Boxes
	} as const;
	const Icon = $derived(icons[kind]);
</script>

<span title={KIND_LABEL[kind]} class="inline-flex text-muted-foreground"><Icon class={cls} /></span>
