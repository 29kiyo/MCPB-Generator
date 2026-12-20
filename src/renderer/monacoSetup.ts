import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import schema02 from '../core/schemas/mcpb-manifest-v0.2.schema.json';
import schema03 from '../core/schemas/mcpb-manifest-v0.3.schema.json';
import schema04 from '../core/schemas/mcpb-manifest-v0.4.schema.json';

(self as any).MonacoEnvironment = {
  getWorker(_: unknown, label: string) {
    if (label === 'json') return new jsonWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};

const SCHEMAS: Record<string, any> = { '0.2': schema02, '0.3': schema03, '0.4': schema04 };

export function setManifestSchema(version: string) {
  const schema = SCHEMAS[version] ?? schema02;
  monaco.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    schemas: [{ uri: `mcpb://schema/manifest-${version}.json`, fileMatch: ['*manifest.json'], schema }],
  });
}

monaco.typescript.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
monaco.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });

export { monaco };
