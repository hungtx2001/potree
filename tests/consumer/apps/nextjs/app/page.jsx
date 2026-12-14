'use client';

import dynamic from 'next/dynamic';

const PotreeClient = dynamic(() => import('../components/PotreeClient.jsx'), {
	ssr: false,
	loading: () => <div id="potree-loading">loading client-only viewer</div>,
});

export default function Page() {
	return <PotreeClient />;
}
