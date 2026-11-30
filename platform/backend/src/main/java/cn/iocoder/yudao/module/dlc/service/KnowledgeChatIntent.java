package cn.iocoder.yudao.module.dlc.service;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.regex.Pattern;

final class KnowledgeChatIntent {
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final Pattern EXPLICIT_MONTH = Pattern.compile("(?<!\\d)([1-9]\\d{3})[年/-](0?[1-9]|1[0-2])(?:月|(?=[^\\d]|$))");
    private static final Pattern EXACT_DAY = Pattern.compile("(?<!\\d)([1-9]\\d{3})-(0[1-9]|1[0-2])-([0-3][0-9])(?!\\d)");
    private static final Pattern PROJECT_NUMBER = Pattern.compile("#(\\d+)");
    private static final Pattern GLOBAL = Pattern.compile("全部(?:项目|资料|知识库)|所有(?:项目|资料)|跨项目|扩大(?:检索|搜索)?范围|全公司");
    private static final Pattern CURRENT = Pattern.compile("这个项目|本项目|当前项目|此项目");
    private static final Pattern FOLLOW_UP = Pattern.compile("^(?:那|然后|接着|继续|再|对比|展开|补充|具体|只看|查看|总结|换个|按|上期|上一期|下期|它|这些|其中|第[一二三四五六七八九十0-9]+)|上期|上一期|前面|刚才|刚说|上一轮|上述|同类");
    private static final Pattern UPLOAD = Pattern.compile("(?:录入|入库|上传|收录)(?:的资料|的文档|日期|时间)|(?:期间|以内|以来)(?:录入|上传|入库)|(?:上个月|上月|本月|这个月|上周|本周|今年|\\d{4}年\\d{1,2}月)(?:录入|上传|入库)");
    private static final Pattern GENERIC = Pattern.compile("能不能|可不可以|请问|麻烦|帮我|请帮|有哪些|有没有|怎么样|是什么|有什么|请|一下|给我|怎么|还有吗|再查|再看|继续|与之相关|扩大检索范围");

    private KnowledgeChatIntent() {}

    static Resolution resolve(String text, Long pageProject, Long pickedProject, Scope previous,
                              boolean selectedOption, List<ProjectRepository.Project> accessible) {
        boolean global = GLOBAL.matcher(text).find();
        boolean follow = selectedOption || follows(text);
        Long scoped = allowed(pickedProject, accessible);
        if (scoped == null && !global) {
            var explicit = PROJECT_NUMBER.matcher(text).results().map(result -> result.group(1)).distinct().toList();
            var matched = accessible.stream().filter(item -> explicit.isEmpty() ? text.contains(item.name()) : explicit.contains(Long.toString(item.id()))).toList();
            if (!explicit.isEmpty()) {
                if (explicit.size() == 1 && matched.size() == 1) scoped = matched.getFirst().id();
            } else if (!matched.isEmpty()) {
                int longest = matched.stream().mapToInt(item -> item.name().length()).max().orElse(0);
                var exact = matched.stream().filter(item -> item.name().length() == longest).toList();
                if (exact.size() > 1 && exact.stream().map(ProjectRepository.Project::name).distinct().count() == 1) {
                    return new Resolution(new Scope(null, false, null, null, false), exact, follow);
                }
                boolean crossProject = matched.size() > 1 && (text.contains("对比") || text.contains("分别"));
                if (!crossProject && (matched.stream().map(ProjectRepository.Project::name).distinct().count() == 1
                        || matched.stream().allMatch(item -> exact.getFirst().name().contains(item.name())))) scoped = exact.getFirst().id();
            } else if (CURRENT.matcher(text).find()) {
                scoped = allowed(pageProject, accessible);
                if (scoped == null && previous != null) scoped = allowed(previous.project(), accessible);
            } else if (follow && previous != null) scoped = allowed(previous.project(), accessible);
        }
        boolean enterprise = !global && (text.contains("企业共享") || text.contains("公司共享")
                || follow && scoped == null && previous != null && previous.enterprise());
        Period period = period(text, follow ? previous : null);
        boolean upload = UPLOAD.matcher(text).find() || follow && previous != null && previous.uploadDate()
                && (period.from() != null || period.to() != null);
        return new Resolution(new Scope(scoped, enterprise, period.from(), period.to(), upload), List.of(), follow);
    }

    static boolean follows(String text) { return FOLLOW_UP.matcher(text.strip()).find(); }

    static String searchText(String text, String previousQuery, boolean contextual) {
        String cleaned = GENERIC.matcher(text).replaceAll(" ").replaceAll("\\s+", " ").strip();
        if (contextual && previousQuery != null && !previousQuery.isBlank() && !cleaned.contains(previousQuery)) {
            return clip(previousQuery + " " + cleaned, 1800);
        }
        return cleaned.isBlank() ? text : cleaned;
    }

    static String clip(String text, int length) {
        int end = Math.min(length, text.length());
        if (end != 0 && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    private static Long allowed(Long id, List<ProjectRepository.Project> accessible) {
        return id != null && accessible.stream().anyMatch(item -> item.id() == id) ? id : null;
    }

    private static Period period(String text, Scope previous) {
        var days = EXACT_DAY.matcher(text).results().limit(2).map(match -> parseDay(match.group())).filter(java.util.Objects::nonNull).toList();
        if (!days.isEmpty()) {
            LocalDate first = days.getFirst(), last = days.getLast();
            return last.isBefore(first) ? new Period(last, first) : new Period(first, last);
        }
        var month = EXPLICIT_MONTH.matcher(text);
        if (month.find()) return month(YearMonth.of(Integer.parseInt(month.group(1)), Integer.parseInt(month.group(2))));
        LocalDate today = LocalDate.now(ZONE);
        if (text.contains("上个月") || text.contains("上月")) return month(YearMonth.from(today).minusMonths(1));
        if (text.contains("本月") || text.contains("这个月")) return month(YearMonth.from(today));
        if (text.contains("上周") || text.contains("本周")) {
            LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
            if (text.contains("上周")) monday = monday.minusWeeks(1);
            return new Period(monday, monday.plusDays(6));
        }
        if (text.contains("今年")) return new Period(today.withDayOfYear(1), today.withMonth(12).withDayOfMonth(31));
        if (text.contains("近一个月") || text.contains("最近") || text.contains("近30天")) return new Period(today.minusDays(29), today);
        if (previous != null && previous.from() != null && previous.to() != null && (text.contains("上期") || text.contains("上一期"))) {
            if (previous.from().getDayOfMonth() == 1 && previous.to().equals(YearMonth.from(previous.from()).atEndOfMonth())) {
                return month(YearMonth.from(previous.from()).minusMonths(1));
            }
            long length = previous.to().toEpochDay() - previous.from().toEpochDay() + 1;
            return new Period(previous.from().minusDays(length), previous.from().minusDays(1));
        }
        return previous == null ? new Period(null, null) : new Period(previous.from(), previous.to());
    }

    private static LocalDate parseDay(String text) {
        try { return LocalDate.parse(text); }
        catch (java.time.DateTimeException error) { return null; }
    }

    private static Period month(YearMonth month) { return new Period(month.atDay(1), month.atEndOfMonth()); }
    private record Period(LocalDate from, LocalDate to) {}
    record Scope(Long project, boolean enterprise, LocalDate from, LocalDate to, boolean uploadDate) {}
    record Resolution(Scope scope, List<ProjectRepository.Project> choices, boolean follow) {}
}
