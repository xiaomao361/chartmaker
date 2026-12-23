import {offer} from "./lending.mjs";

// This older entry point is linked by the project manifest.
export class Desk {
  offer(collection: string, member: string) {
    return offer(collection, member);
  }
}
