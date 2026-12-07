package dev.austai.backend.secondclassroom.model;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.INVALID_INPUT;

import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

public enum RankingScope {
    MAJOR(9),
    CLASS(10);
    public final int level;

    /**
     * @param level observed upstream scope
     */
    RankingScope(int level) {
        this.level = level;
    }

    /**
     * @param level requested scope
     * @return confirmed scope; rejects all unknown values
     */
    public static RankingScope from(int level) {
        for (var scope : values()) if (scope.level == level) return scope;
        throw new SecondClassroomFailure(INVALID_INPUT);
    }
}
