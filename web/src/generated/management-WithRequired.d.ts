import type { paths } from "./management-paths";
import type { webhooks } from "./management-webhooks";
import type { components } from "./management-components";
import type { $defs } from "./management-$defs";
import type { operations } from "./management-operations";
type WithRequired<T, K extends keyof T> = T & {
    [P in K]-?: T[P];
};
