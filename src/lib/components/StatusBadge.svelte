<script lang="ts">
	import { CircleAlert, CircleArrowDown, CircleCheck, CircleDashed, CircleHelp, CirclePause, Wrench } from '@lucide/svelte';
	import type { MonitorStatus } from '#lib/types.ts';
	import { STATUS_LABEL } from '#lib/monitors.ts';

	/** Status as an icon and a word: never color alone. */
	let { status }: { status: MonitorStatus } = $props();
	const look = {
		up: { cls: 'badge-success', icon: CircleCheck },
		down: { cls: 'badge-danger', icon: CircleArrowDown },
		partial: { cls: 'badge-warning', icon: CircleAlert },
		pending: { cls: 'badge-warning', icon: CircleDashed },
		maintenance: { cls: 'badge-info', icon: Wrench },
		paused: { cls: '', icon: CirclePause },
		unknown: { cls: '', icon: CircleHelp }
	} as const;
	const l = $derived(look[status]);
</script>

<span class="badge {l.cls}"><l.icon />{STATUS_LABEL[status]}</span>
