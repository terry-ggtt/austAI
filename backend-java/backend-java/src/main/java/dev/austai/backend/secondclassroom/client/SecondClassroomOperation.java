package dev.austai.backend.secondclassroom.client;

/**
 * Reviewed endpoints; authenticated reads include the three operations verified by live comparison.
 */
public enum SecondClassroomOperation {
    LOGIN("token", false),
    ENROLL("activity/enroll/person", true),
    CANCEL("activity/enroll/cancel/person", true),
    PARTICIPANT("activity/detail/participant", true),
    MY_ACTIVITIES("activity/my-list", true),
    MODULES("is/module", true),
    FLOW_TEMPLATES("flow-template/list", true),
    CREDIT_RULES("dict/school/system-para/credit/list", true),
    APPEALS("credit/user/appeal-list", true),
    NOTICES("message/notice/list", true),
    UNREAD("message/notice/un-read-count", true),
    PROFILE("student/user/my-info", true),
    ACTIVITIES("page/activity/list", true),
    DETAIL("activity/detail/non-member", true),
    ACTIVITY_CHOICES("dict/activity/choice-sort", true),
    ACTIVITY_NOTICES("activity/noticeListNew", true),
    ACTIVITY_MATERIALS("activity/material/list", true),
    ORGANIZATIONS("organization/department", true),
    TRANSCRIPT("student/user/transcript", true),
    CONFIG("decimal", true),
    UNIT("dict/school/system-para/list", true),
    RANK("student/achievement/rank", true),
    SELF_RANK("student/achievement/self/rank", true);
    public final String path;
    public final boolean authenticated;

    /**
     * @param path captured relative path
     * @param authenticated confirmed raw JWT requirement
     */
    SecondClassroomOperation(String path, boolean authenticated) {
        this.path = path;
        this.authenticated = authenticated;
    }
}
