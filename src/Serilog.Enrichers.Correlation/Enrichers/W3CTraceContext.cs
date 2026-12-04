using Serilog.Events;
using System.Diagnostics;

namespace Serilog.Enrichers
{
	/// <summary>
	/// Reads W3C Trace Context identifiers (https://www.w3.org/TR/trace-context/) for a log event and
	/// owns the property names both enrichers write.
	/// trace-id is 32 lowercase hex chars, parent/span-id is 16; all-zero ids are invalid and ignored.
	/// </summary>
	internal static class W3CTraceContext
	{
		internal const string CorrelationIdPropertyName = "CorrelationId";
		internal const string TraceIdPropertyName = "TraceId";
		internal const string SpanIdPropertyName = "SpanId";

		/// <summary>The event's trace-id, falling back to the ambient <see cref="Activity"/>; null when neither is valid.</summary>
		internal static string GetTraceId(LogEvent logEvent)
		{
			ActivityTraceId? traceId = logEvent.TraceId ?? Activity.Current?.TraceId;
			return traceId is { } id && id != default ? id.ToHexString() : null;
		}

		/// <summary>The event's span-id, falling back to the ambient <see cref="Activity"/>; null when neither is valid.</summary>
		internal static string GetSpanId(LogEvent logEvent)
		{
			ActivitySpanId? spanId = logEvent.SpanId ?? Activity.Current?.SpanId;
			return spanId is { } id && id != default ? id.ToHexString() : null;
		}

		/// <summary>Adds TraceId / SpanId as hex-string properties when present.</summary>
		internal static void AddTraceProperties(LogEvent logEvent, string traceId, string spanId)
		{
			if (traceId != null)
				logEvent.AddOrUpdateProperty(new LogEventProperty(TraceIdPropertyName, new ScalarValue(traceId)));

			if (spanId != null)
				logEvent.AddOrUpdateProperty(new LogEventProperty(SpanIdPropertyName, new ScalarValue(spanId)));
		}

		internal static void AddCorrelationId(LogEvent logEvent, string correlationId)
		{
			logEvent.AddOrUpdateProperty(new LogEventProperty(CorrelationIdPropertyName, new ScalarValue(correlationId)));
		}
	}
}
