import {h} from "vue";
import {ChartmakerReader, type ChartmakerReaderProps} from "@xiaomao361/chartmaker-vue";
import {mount, type ReaderHandle} from "@xiaomao361/chartmaker-reader";

const options: ChartmakerReaderProps = {enabled: true, endpoint: "/rules/", identityKey: 0};
h(ChartmakerReader, options);
h(ChartmakerReader);
function example(element: HTMLElement, data: unknown) {
  const handle: ReaderHandle = mount(element, data, {loadWorkspace: async () => ({})});
  handle.destroy();
  // @ts-expect-error A plain object is not a DOM container.
  mount({}, data);
  // @ts-expect-error A workspace loader must be an asynchronous function.
  mount(element, data, {loadWorkspace: true});
  // @ts-expect-error Session identifiers are scalar.
  options.identityKey = {};
}
void example;
