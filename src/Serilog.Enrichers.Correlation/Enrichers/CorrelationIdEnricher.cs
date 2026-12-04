using Serilog.Core;
using Serilog.Events;
using System.Diagnostics;

namespace Serilog.Enrichers
{
	/// <summary>
	/// Sets <c>CorrelationId</c> to the W3C trace-id of the current <see cref="Activity"/>, so every
	/// event in one distributed trace shares the same id. ASP.NET Core and HttpClient propagate the
	/// trace-id via the <c>traceparent</c> header automatically.
	/// </summary>
	public class CorrelationIdEnricher : ILogEventEnricher
	{
		/// <summary>
		/// Used only when no Activity is in scope (e.g. a console app outside any trace).
		/// Same W3C trace-id format, stable for the life of this enricher.
		/// </summary>
		private readonly string _fallbackCorrelationId = ActivityTraceId.CreateRandom().ToHexString();

		public void Enrich(LogEvent logEvent, ILogEventPropertyFactory propertyFactory)
		{
			string traceId = W3CTraceContext.GetTraceId(logEvent);
			string spanId = W3CTraceContext.GetSpanId(logEvent);

			W3CTraceContext.AddTraceProperties(logEvent, traceId, spanId);

			W3CTraceContext.AddCorrelationId(logEvent, traceId ?? _fallbackCorrelationId);
		}
	}
}
