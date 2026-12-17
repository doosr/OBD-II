import React, { Suspense, lazy } from 'react';

// Dessin 3D chargé à part (three.js) avec message d'attente, et message clair si le
// chargement ou WebGL échoue au lieu d'une page blanche.
const CarTwin3D = lazy(() => import('./CarTwin3D'));

class TwinErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="twin3d" style={{ height: this.props.height }}>
          <div className="twin3d-error">
            Jumeau 3D non affiché ({String(this.state.error?.message || this.state.error).slice(0, 120)}). Rechargez la page.
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function TwinView(props) {
  const height = props.height || 460;
  return (
    <TwinErrorBoundary height={height}>
      <Suspense
        fallback={(
          <div className="twin3d" style={{ height }}>
            <div className="twin3d-error">Chargement du jumeau 3D…</div>
          </div>
        )}
      >
        <CarTwin3D {...props} height={height} />
      </Suspense>
    </TwinErrorBoundary>
  );
}
