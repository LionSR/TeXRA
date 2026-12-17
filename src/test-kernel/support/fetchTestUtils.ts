/**
 * HTTP client support for suites that must not reach the network.
 */

// Third-party imports
import { Effect, Layer } from 'effect';
import { HttpClient } from 'effect/http';

/** The HTTP client of a suite that answers no HTTP: any request dies, so an
 *  unexpected one fails the test instead of reaching the network. */
export const noHttpClientLayer = Layer.succeed(HttpClient.HttpClient)(
  HttpClient.make((request) =>
    Effect.die(
      new Error(`unexpected HTTP request: ${request.method} ${request.url}`),
    ),
  ),
);
