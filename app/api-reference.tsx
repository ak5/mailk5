import { useEffect, useRef, useState } from "react";
import bundleUrl from "swagger-ui-dist/swagger-ui-bundle.js?url";
import stylesUrl from "swagger-ui-dist/swagger-ui.css?url";
import "./api-reference.css";
import { openapi } from "../workers/openapi";

declare global {
  interface Window {
    SwaggerUIBundle?: (options: {
      domNode: HTMLElement;
      spec: typeof openapi;
      supportedSubmitMethods: string[];
      validatorUrl: null;
    }) => void;
  }
}

export default function ApiReference() {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const mount = () => {
      if (container.current && window.SwaggerUIBundle) {
        window.SwaggerUIBundle({
          domNode: container.current,
          spec: openapi,
          supportedSubmitMethods: [],
          validatorUrl: null,
        });
      }
    };
    if (window.SwaggerUIBundle) {
      mount();
      return;
    }
    const script = document.createElement("script");
    script.src = bundleUrl;
    script.onload = mount;
    script.onerror = () => setFailed(true);
    document.head.appendChild(script);
    return () => { script.remove(); };
  }, []);

  return <>
    <link rel="stylesheet" href={stylesUrl}/>
    {failed && <p role="alert">The API reference could not load. Reload the page to try again.</p>}
    <div className="api-reference" ref={container}/>
  </>;
}
