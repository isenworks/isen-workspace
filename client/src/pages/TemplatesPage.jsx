import TemplateShell from './templates/TemplateShell.jsx';
import { TEMPLATES } from './templates/registry.js';

/* 模板页入口：外壳 + 注册表，具体模板见 ./templates/*Template.jsx */
export default function TemplatesPage() {
  return <TemplateShell templates={TEMPLATES} />;
}
