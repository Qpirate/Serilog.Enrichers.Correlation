using FakeItEasy;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using NUnit.Framework;
using Serilog.Core;
using Serilog.Enrichers;
using Serilog.Events;
using Serilog.Tests.Support;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text.RegularExpressions;

namespace Serilog.Tests.Enrichers
{
	[TestFixture]
	[Parallelizable]
	public class W3CTraceContextTests
	{
		private const string HeaderKey = "x-correlation-id";
		private static readonly Regex TraceIdFormat = new("^[0-9a-f]{32}$");
		private static readonly Regex SpanIdFormat = new("^[0-9a-f]{16}$");

		private static (Logger Logger, List<LogEvent> Events) CreateLogger(ILogEventEnricher enricher)
		{
			List<LogEvent> events = [];
			Logger logger = new LoggerConfiguration()
				.Enrich.With(enricher)
				.WriteTo.Sink(new DelegateSink.DelegatingSink(events.Add))
				.CreateLogger();
			return (logger, events);
		}

		private static string Prop(LogEvent evt, string name) => (string)evt.Properties[name].LiteralValue();

		private static Activity StartW3CActivity()
		{
			Activity activity = new("test");
			activity.SetIdFormat(ActivityIdFormat.W3C);
			return activity.Start();
		}

		[Test]
		public void CorrelationIdEnricher_InsideActivity_UsesW3CTraceId()
		{
			(Logger logger, List<LogEvent> events) = CreateLogger(new CorrelationIdEnricher());

			using Activity activity = StartW3CActivity();
			logger.Information("inside trace");

			LogEvent evt = events[0];
			Assert.That(Prop(evt, "CorrelationId"), Is.EqualTo(activity.TraceId.ToHexString()));
			Assert.That(Prop(evt, "TraceId"), Does.Match(TraceIdFormat));
			Assert.That(Prop(evt, "SpanId"), Does.Match(SpanIdFormat));
			Assert.That(Prop(evt, "SpanId"), Is.EqualTo(activity.SpanId.ToHexString()));
		}

		[Test]
		public void CorrelationIdEnricher_SeparateTraces_GetSeparateCorrelationIds()
		{
			(Logger logger, List<LogEvent> events) = CreateLogger(new CorrelationIdEnricher());

			using (StartW3CActivity()) logger.Information("trace one");
			using (StartW3CActivity()) logger.Information("trace two");

			Assert.That(Prop(events[0], "CorrelationId"), Is.Not.EqualTo(Prop(events[1], "CorrelationId")));
		}

		[Test]
		public void CorrelationIdEnricher_AfterTraceEnds_DoesNotReusePreviousTraceId()
		{
			// Regression: the old enricher kept the last trace-id in a shared field, so logs outside
			// any request were stamped with whichever request happened to log last.
			(Logger logger, List<LogEvent> events) = CreateLogger(new CorrelationIdEnricher());

			string traceId;
			using (Activity activity = StartW3CActivity())
			{
				traceId = activity.TraceId.ToHexString();
				logger.Information("in request");
			}
			logger.Information("after request");

			Assert.That(Prop(events[1], "CorrelationId"), Is.Not.EqualTo(traceId));
			Assert.That(Prop(events[1], "CorrelationId"), Does.Match(TraceIdFormat));
			Assert.That(events[1].Properties.ContainsKey("TraceId"), Is.False);
		}

		[Test]
		public void CorrelationIdEnricher_NoActivity_FallbackIsW3CFormatAndStablePerInstance()
		{
			CorrelationIdEnricher enricher = new();
			(Logger logger, List<LogEvent> events) = CreateLogger(enricher);
			(Logger other, List<LogEvent> otherEvents) = CreateLogger(new CorrelationIdEnricher());

			Assert.That(Activity.Current, Is.Null, "test must run outside any trace");
			logger.Information("one");
			logger.Information("two");
			other.Information("other instance");

			string id = Prop(events[0], "CorrelationId");
			Assert.That(id, Does.Match(TraceIdFormat));
			Assert.That(Prop(events[1], "CorrelationId"), Is.EqualTo(id));
			Assert.That(Prop(otherEvents[0], "CorrelationId"), Is.Not.EqualTo(id));
		}

		[Test]
		public void ObsoleteWithCorrelationIdHeaderKey_ForwardsToTraceIdEnricher()
		{
			List<LogEvent> events = [];
#pragma warning disable CS0618 // exercising the obsolete overload on purpose
			Logger logger = new LoggerConfiguration()
				.Enrich.WithCorrelationId("x-ignored")
#pragma warning restore CS0618
				.WriteTo.Sink(new DelegateSink.DelegatingSink(events.Add))
				.CreateLogger();

			using Activity activity = StartW3CActivity();
			logger.Information("request");

			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo(activity.TraceId.ToHexString()));
		}

		[Test]
		public void HeaderEnricher_NoHeader_UsesTraceIdAndEchoesIt()
		{
			DefaultHttpContext httpContext = new();
			(Logger logger, List<LogEvent> events) = CreateLogger(CreateHeaderEnricher(httpContext));

			using Activity activity = StartW3CActivity();
			logger.Information("request");

			string expected = activity.TraceId.ToHexString();
			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo(expected));
			Assert.That(httpContext.Response.Headers[HeaderKey].ToString(), Is.EqualTo(expected));
		}

		[TestCase("abc\r\nSet-Cookie: x=1", TestName = "HeaderEnricher_CrlfInjection_IsRejected")]
		[TestCase("<script>alert(1)</script>", TestName = "HeaderEnricher_Markup_IsRejected")]
		[TestCase("has space", TestName = "HeaderEnricher_Whitespace_IsRejected")]
		public void HeaderEnricher_InvalidInboundHeader_FallsBackToTraceId(string inbound)
		{
			DefaultHttpContext httpContext = new();
			httpContext.Request.Headers[HeaderKey] = inbound;
			(Logger logger, List<LogEvent> events) = CreateLogger(CreateHeaderEnricher(httpContext));

			using Activity activity = StartW3CActivity();
			logger.Information("request");

			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo(activity.TraceId.ToHexString()));
		}

		[Test]
		public void HeaderEnricher_OverlongInboundHeader_IsRejected()
		{
			DefaultHttpContext httpContext = new();
			httpContext.Request.Headers[HeaderKey] = new string('a', CorrelationIdValidator.MaxLength + 1);
			(Logger logger, List<LogEvent> events) = CreateLogger(CreateHeaderEnricher(httpContext));

			using Activity activity = StartW3CActivity();
			logger.Information("request");

			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo(activity.TraceId.ToHexString()));
		}

		[Test]
		public void HeaderEnricher_NoActivityAndNoHeader_UsesTraceIdentifier()
		{
			DefaultHttpContext httpContext = new() { TraceIdentifier = "0HN1:00000001" };
			(Logger logger, List<LogEvent> events) = CreateLogger(CreateHeaderEnricher(httpContext));

			Assert.That(Activity.Current, Is.Null, "test must run outside any trace");
			logger.Information("request");

			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo("0HN1:00000001"));
			Assert.That(events[0].Properties.ContainsKey("TraceId"), Is.False);
		}

		[Test]
		public void HeaderEnricher_ResponseStarted_DoesNotWriteHeader()
		{
			DefaultHttpContext httpContext = new();
			httpContext.Features.Set<IHttpResponseFeature>(new StartedResponseFeature());
			(Logger logger, List<LogEvent> events) = CreateLogger(CreateHeaderEnricher(httpContext));

			using Activity activity = StartW3CActivity();
			Assert.That(() => logger.Information("late log"), Throws.Nothing);

			Assert.That(httpContext.Response.Headers.ContainsKey(HeaderKey), Is.False);
			Assert.That(Prop(events[0], "CorrelationId"), Is.EqualTo(activity.TraceId.ToHexString()));
		}

		[TestCase("4bf92f3577b34da6a3ce929d0e0e4736", ExpectedResult = true)]
		[TestCase("0f8fad5b-d9cb-469f-a165-70867728950e", ExpectedResult = true)]
		[TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", ExpectedResult = true)]
		[TestCase("tenant:order_42.v1", ExpectedResult = true)]
		[TestCase("", ExpectedResult = false)]
		[TestCase(null, ExpectedResult = false)]
		[TestCase("a\nb", ExpectedResult = false)]
		[TestCase("a;b", ExpectedResult = false)]
		public bool Validator_AcceptsTokensOnly(string value) => CorrelationIdValidator.IsValid(value);

		private static CorrelationIdHeaderEnricher CreateHeaderEnricher(HttpContext httpContext)
		{
			IHttpContextAccessor accessor = A.Fake<IHttpContextAccessor>();
			A.CallTo(() => accessor.HttpContext).Returns(httpContext);
			return new CorrelationIdHeaderEnricher(HeaderKey, accessor);
		}

		private sealed class StartedResponseFeature : HttpResponseFeature
		{
			public override bool HasStarted => true;
		}
	}
}
