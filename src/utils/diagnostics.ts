import type { ErrorEvent, Event, TransactionEvent } from '@sentry/react-native';

// SDK defaults still collect URLs, console text and exception values with
// sendDefaultPii disabled. Only pass build metadata and structural diagnostics.
function metadata(event: Event) {
  const { event_id, timestamp, environment, sdk, release, dist, platform, level } = event;
  const trace = event.contexts?.trace;
  return {
    event_id, timestamp, environment, sdk, release, dist, platform, level,
    contexts: trace ? {
      trace: {
        op: trace.op, status: trace.status, span_id: trace.span_id,
        parent_span_id: trace.parent_span_id, trace_id: trace.trace_id,
      },
    } : undefined,
  };
}

function bundlePath(filename?: string) {
  const path = filename?.split(/[?#]/, 1)[0] ?? '';
  return /^(?:app:\/\/\/)?[\w.-]+\.(?:js|bundle|hbc)$/.test(path) ? path : undefined;
}

export function diagnosticError(event: ErrorEvent): ErrorEvent {
  const values = event.exception?.values?.map(({ type, mechanism, stacktrace }) => ({
    type: type && /^[\w.]{1,64}$/.test(type) ? type : 'Error',
    value: '[Filtered]',
    mechanism: mechanism && { type: mechanism.type, handled: mechanism.handled },
    stacktrace: stacktrace && {
      frames: stacktrace.frames?.map(frame => ({
        filename: bundlePath(frame.filename),
        lineno: frame.lineno, colno: frame.colno, in_app: frame.in_app,
        function: frame.function && /^[\w.$]{1,100}$/.test(frame.function) ? frame.function : undefined,
      })),
    },
  }));
  return {
    ...metadata(event),
    type: undefined,
    ...(values?.length ? { exception: { values } } : { message: 'Client error' }),
    debug_meta: {
      images: event.debug_meta?.images?.flatMap(image => {
        const file = bundlePath(image.code_file);
        return image.type === 'sourcemap' && file
          ? [{ type: image.type, code_file: file, debug_id: image.debug_id }] : [];
      }),
    },
  };
}

export function diagnosticTransaction(event: TransactionEvent): TransactionEvent {
  return {
    ...metadata(event),
    type: 'transaction',
    transaction: event.contexts?.trace?.op || 'app',
    start_timestamp: event.start_timestamp,
    spans: event.spans?.map(({ op, trace_id, parent_span_id, span_id, start_timestamp, timestamp, status }) => ({
      op, trace_id, parent_span_id, span_id, start_timestamp, timestamp, status, data: {},
    })),
  };
}
