<script lang="ts">
	/**
	 * Vigil: a watch-fire, the flame someone keeps burning through the night. The flame sways and
	 * its core flickers; still when `still`, or when motion is turned off. static/favicon.svg is
	 * the still frame.
	 */
	let { size = 28, still = false }: { size?: number; still?: boolean } = $props();
	// Gradient ids must be unique per instance; the logo appears more than once on some pages.
	const id = $props.id();
</script>

<svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" class="shrink-0" class:still>
	<defs>
		<linearGradient id="{id}-bg" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#2a1d0c" />
			<stop offset="1" stop-color="#140d05" />
		</linearGradient>
		<linearGradient id="{id}-flame" x1="0" y1="1" x2="0" y2="0">
			<stop offset="0" stop-color="#f59e0b" />
			<stop offset="0.6" stop-color="#fbbf24" />
			<stop offset="1" stop-color="#fde68a" />
		</linearGradient>
		<radialGradient id="{id}-glow" cx="0.5" cy="0.62" r="0.5">
			<stop offset="0" stop-color="#f59e0b" stop-opacity="0.45" />
			<stop offset="1" stop-color="#f59e0b" stop-opacity="0" />
		</radialGradient>
	</defs>
	<rect width="32" height="32" rx="8" fill="url(#{id}-bg)" />
	<rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#fbbf24" stroke-opacity="0.18" />
	<circle cx="16" cy="19" r="12" fill="url(#{id}-glow)" class="glow" />
	<!-- the brazier -->
	<path d="M9.5 23.5h13l-1.6 3.2a1 1 0 0 1-.9.55h-8a1 1 0 0 1-.9-.55Z" fill="#fde68a" fill-opacity="0.85" />
	<g class="flame">
		<path d="M16 5.2c.6 3.1 3.1 4.7 4.6 7.2 1.6 2.6 1.5 6 -.4 8.3a5.6 5.6 0 0 1-8.4 0c-1.9-2.3-2-5.4-.6-7.9.6-1.1 1.5-2 2.3-3 .5 1.3 1.2 2.1 2.1 2.6-.3-2.6-.1-4.9.4-7.2Z" fill="url(#{id}-flame)" />
		<path class="core" d="M16 13.4c.5 1.6 2.4 2.6 2.4 4.9a2.4 2.4 0 0 1-4.8 0c0-1.3.7-2 1.3-2.7.2.6.5 1 .9 1.2-.1-1.2 0-2.4.2-3.4Z" fill="#fff7e0" />
	</g>
</svg>

<style>
	.flame {
		transform-origin: 16px 22px;
		animation: sway 3.2s ease-in-out infinite;
	}
	.core {
		transform-origin: 16px 19px;
		animation: flicker 1.7s ease-in-out infinite;
	}
	.glow {
		animation: breathe 3.2s ease-in-out infinite;
	}
	@keyframes sway {
		0%,
		100% {
			transform: rotate(-2deg) scaleY(1);
		}
		50% {
			transform: rotate(2deg) scaleY(1.04);
		}
	}
	@keyframes flicker {
		0%,
		100% {
			transform: scale(1);
			opacity: 1;
		}
		40% {
			transform: scale(0.9, 1.08);
			opacity: 0.85;
		}
		70% {
			transform: scale(1.05, 0.95);
		}
	}
	@keyframes breathe {
		50% {
			opacity: 0.7;
		}
	}
	.still .flame,
	.still .core,
	.still .glow {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.flame,
		.core,
		.glow {
			animation: none;
		}
	}
</style>
